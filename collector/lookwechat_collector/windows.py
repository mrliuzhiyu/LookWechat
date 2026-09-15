"""Read-only discovery of the user's running Windows WeChat. No key files or logs."""
import json
import os
from pathlib import Path
import subprocess
import sys

from .records import CollectorError


def processes():
    if sys.platform != 'win32':
        return []
    script = "$p=@(Get-Process Weixin,WeChat -ErrorAction SilentlyContinue); @($p | ForEach-Object { @{pid=$_.Id;version=$_.MainModule.FileVersionInfo.FileVersion} }) | ConvertTo-Json -Compress"
    try:
        result = subprocess.run(['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', script],
            capture_output=True, timeout=12, creationflags=0x08000000, check=False)
        data = json.loads(result.stdout.decode('utf-8-sig').strip() or '[]')
        return data if isinstance(data, list) else [data]
    except (OSError, ValueError, subprocess.TimeoutExpired):
        raise CollectorError('DETECTION_FAILED', '暂时无法检测微信，稍后自动重试') from None


def launch_wechat():
    if sys.platform != 'win32':
        raise CollectorError('PLATFORM_UNSUPPORTED', '请在 Windows 电脑上登录微信')
    import winreg
    candidates = []
    for hive in (winreg.HKEY_CURRENT_USER, winreg.HKEY_LOCAL_MACHINE):
        for subkey in ('Software\\Tencent\\Weixin', 'Software\\Tencent\\WeChat'):
            try:
                with winreg.OpenKey(hive, subkey) as handle:
                    base = Path(winreg.QueryValueEx(handle, 'InstallPath')[0])
                    candidates.extend([base / 'Weixin.exe', base / 'WeChat.exe'])
            except OSError:
                pass
    candidates.extend([Path(os.environ.get('ProgramFiles', 'C:/Program Files')) / 'Tencent/Weixin/Weixin.exe'])
    for path in candidates:
        if path.is_file():
            subprocess.Popen([str(path)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            return True
    raise CollectorError('WECHAT_NOT_INSTALLED', '未找到微信，请先安装并登录电脑微信')
