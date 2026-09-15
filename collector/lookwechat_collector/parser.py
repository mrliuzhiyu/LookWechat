"""Rewrite of message normalization; media remains metadata until an asset adapter exists."""
from datetime import datetime, timezone
import io
import re
from defusedxml import ElementTree as ET
from .records import CollectorError


def decode_content(value) -> str:
    if isinstance(value, bytes):
        if value.startswith(b"\x28\xb5\x2f\xfd"):
            import zstandard
            try:
                with zstandard.ZstdDecompressor().stream_reader(io.BytesIO(value)) as reader:
                    value = reader.read(1_000_001)
                if len(value) > 1_000_000:
                    raise CollectorError("RECORD_TOO_LARGE", "消息解压后过大，未提交本批次")
            except zstandard.ZstdError:
                raise CollectorError("PARSE_FAILED", "消息压缩格式不支持，未提交本批次") from None
        value = value.decode("utf-8", errors="replace")
    text = str(value or "")
    if len(text) > 100_000:
        raise CollectorError("RECORD_TOO_LARGE", "单条消息过大，请缩小导入范围")
    return text


def normalize_message(row: dict, conversation: str = "filehelper") -> dict | None:
    local_type = int(row.get("local_type", row.get("type", 0)) or 0)
    if local_type == 10000:
        return None
    kind_code = local_type & 0xFFFFFFFF
    content = decode_content(row.get("message_content", row.get("content", "")))
    source_id = str(row.get("server_id") or f"local:{row['local_id']}")
    try:
        timestamp = datetime.fromtimestamp(int(row["create_time"]), timezone.utc).isoformat()
    except (KeyError, ValueError, TypeError, OSError, OverflowError):
        raise CollectorError("PARSE_FAILED", "消息时间无效，未提交本批次") from None
    kinds = {1: "text", 3: "image", 34: "audio", 43: "video", 47: "image"}
    labels = {"image": "图片消息", "audio": "语音消息", "video": "视频消息", "file": "文件消息", "other": "其他消息"}
    kind = kinds.get(kind_code, "other")
    title, text, url = "", content, None
    if kind_code == 49:
        try:
            root = ET.fromstring(content)
            app = root if root.tag == "appmsg" else root.find(".//appmsg")
            if app is None:
                raise ValueError("missing appmsg")
            subtype = app.findtext("type", "")
            kind = {"5": "link", "6": "file", "33": "link", "36": "link", "57": "text"}.get(subtype, "other")
            title = app.findtext("title", "")[:512]
            text = app.findtext("des", "") or title
            raw_url = app.findtext("url", "").strip()
            if raw_url.startswith(("https://", "http://")):
                url = raw_url
            if kind == "link" and not url:
                kind = "other"
        except Exception:
            # Unknown XML is retained as plain text, never evaluated as markup.
            kind, title, text = "other", "暂未识别的复合消息", content
    elif kind == "text":
        match = re.fullmatch(r"https?://[^\s]+", content.strip())
        if match:
            kind, url = "link", match.group(0)
    else:
        text = "已保留消息类型。此版本尚未读取对应的附件文件。"
    title = title or (text.strip().splitlines()[0][:80] if kind in ("text", "link") and text.strip() else labels.get(kind, "微信消息"))
    return dict(source_id=source_id, conversation_id=conversation,
        conversation_name="文件传输助手" if conversation == "filehelper" else conversation,
        kind=kind, title=title, text=text, url=url, occurred_at=timestamp, saved=False)
