"""One bounded JSON Lines request per process; stdout is protocol only, no sensitive logs."""
import json
import platform
from pathlib import Path
import subprocess
import sys
from .records import CollectorError
from .sources import import_json, import_snapshot
from .windows import processes, launch_wechat


def automatic_status():
    # A running process is not proof of login or successful data access.
    status = dict(state='blocked', message='自动导入目前仅面向 Windows 微信，采集适配尚未完成',
                  inserted=0, scanned=0, unavailable=0, has_more=False)
    if sys.platform != 'win32':
        return status
    running = processes()
    if not running:
        return {**status, 'state': 'waiting', 'message': '等待电脑微信登录'}
    version = next((item.get('version') for item in running if item.get('version')), None)
    name = f'微信 {version}' if version else '微信'
    return {**status, 'message': f'已检测到{name}，自动读取尚未适配，未导入消息'}


def probe() -> dict:
    result = dict(platform=platform.system(), running=False, version=None, live_supported=False,
        message="当前支持本地文件导入；实时微信读取尚未完成版本适配。")
    if sys.platform == "win32":
        # Fixed read-only command: process metadata only, no memory scan or message access.
        try:
            output = subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command",
                "$p=Get-Process Weixin,WeChat -ErrorAction SilentlyContinue | Select-Object -First 1; if($p){[Console]::Write($p.MainModule.FileVersionInfo.FileVersion)}"],
                capture_output=True, timeout=12, creationflags=0x08000000, check=False)
            version = output.stdout.decode("utf-8", errors="replace").strip()
            if version:
                result.update(running=True, version=version)
        except (OSError, subprocess.TimeoutExpired):
            result["message"] = "未能获取微信进程信息；仍可导入本地文件。"
    return result


def dispatch(request: dict):
    if not isinstance(request, dict) or request.get("protocol_version") != 1:
        raise CollectorError("PROTOCOL_MISMATCH", "采集协议版本不匹配")
    method = request.get("method")
    if method == "probe":
        return probe()
    if method == 'active_account':
        # Reuse live database mapping ownership; never infer login from old directories.
        from .live_import import main_processes
        from .windows_accounts import mapped_accounts
        roots = mapped_accounts([p['pid'] for p in main_processes()])
        if not roots and request.get('allow_offline') is True:
            # Only AI's imported-library scope may opt in; this never authorizes source reads.
            return {'account_id': None}
        if len(roots) != 1:
            raise CollectorError('ACCOUNT_UNCONFIRMED', '请在电脑微信登录唯一账号后使用 AI')
        return {'account_id': roots[0].name}
    if method == 'automatic_status':
        return automatic_status()
    if method == 'open_wechat':
        return launch_wechat()
    if method == 'read_asset':
        from .live_assets import read_asset
        return read_asset(request)
    if method == 'read_document_text':
        from .document_text import read_document_text
        return read_document_text(request)
    if method == 'read_sticker':
        from .stickers import read_sticker
        return read_sticker(request)
    if method == "import_file":
        value = request.get("path")
        if not isinstance(value, str) or not value:
            raise CollectorError("INVALID_PATH", "请选择一个本地文件")
        path = Path(value)
        if not path.is_file():
            raise CollectorError("FILE_NOT_FOUND", "选择的文件不存在或无法访问")
        if path.suffix.lower() == ".json":
            return import_json(path)
        if path.suffix.lower() in (".db", ".sqlite", ".sqlite3"):
            return import_snapshot(path, request.get("account_id", ""))
        raise CollectorError("UNSUPPORTED_FILE", "支持 LookWechat JSON 或已解密 SQLite 快照")
    raise CollectorError("UNKNOWN_METHOD", "不支持的采集命令")


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    request_id = None
    try:
        raw = sys.stdin.buffer.readline(2_000_001)
        if len(raw) > 2_000_000:
            raise CollectorError("REQUEST_TOO_LARGE", "采集请求超过大小限制")
        request = json.loads(raw)
        if isinstance(request, dict):
            request_id = request.get("id")
        if not isinstance(request_id, str) or len(request_id) > 128:
            raise CollectorError("INVALID_REQUEST", "请求标识无效")
        if request.get('protocol_version') == 2 and request.get('method') in ('sync_live','restore_visuals','watch_live','prepare_media','restore_audio'):
            from .live_import import stream_live
            from .visuals import stream_visuals
            from .live_watch import stream_watch
            from .playback import stream_media
            from .audio_restore import stream_audio
            sequence = 0
            def emit(event, result):
                nonlocal sequence
                sequence += 1
                print(json.dumps(dict(protocol_version=2,id=request_id,seq=sequence,event=event,result=result),ensure_ascii=False),flush=True)
                return sequence
            def acknowledge(seq):
                line=sys.stdin.buffer.readline(4097)
                ack=json.loads(line)
                if len(line)>4096 or ack!={'protocol_version':2,'id':request_id,'seq':seq,'ok':True}:
                    raise CollectorError('ACK_FAILED','入库未确认，采集停止，重试不会跳过消息')
            try:
                {'restore_visuals':stream_visuals,'sync_live':stream_live,'watch_live':stream_watch,'prepare_media':stream_media,'restore_audio':stream_audio}[request['method']](request,emit,acknowledge)
            except Exception as error:
                import traceback
                locations=[f'{Path(frame.filename).name}:{frame.lineno}' for frame in traceback.extract_tb(error.__traceback__)]
                emit('error',dict(message=error.message if isinstance(error,CollectorError) else '读取暂未完成，已入库内容保留，可稍后重试',code=type(error).__name__,locations=locations))
            return
        if len(raw)>65_536:
            raise CollectorError('REQUEST_TOO_LARGE','采集请求超过大小限制')
        result = dispatch(request)
        response = dict(protocol_version=1, id=request_id, ok=True, result=result)
    except CollectorError as error:
        response = dict(protocol_version=1, id=request_id, ok=False, error=dict(code=error.code, message=error.message))
    except (ValueError, TypeError):
        response = dict(protocol_version=1, id=request_id, ok=False, error=dict(code="INVALID_REQUEST", message="采集请求格式错误"))
    except Exception:
        response = dict(protocol_version=1, id=request_id, ok=False, error=dict(code="READ_FAILED", message="读取失败，请检查文件格式、文件权限或是否被占用"))
    print(json.dumps(response, ensure_ascii=False), flush=True)
