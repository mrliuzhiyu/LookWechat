"""Explicit versioned data contract; error messages never echo message contents."""
from datetime import datetime, timezone
from urllib.parse import urlsplit

KINDS = {"text", "link", "image", "file", "video", "audio", "other"}
MAX_RECORDS = 10_000


class CollectorError(Exception):
    def __init__(self, code: str, message: str):
        self.code, self.message = code, message
        super().__init__(message)


def fail(message: str):
    raise CollectorError("INVALID_FORMAT", message)


def string(value, field: str, limit: int, required: bool = False) -> str:
    if not isinstance(value, str) or len(value) > limit or "\x00" in value or (required and not value.strip()):
        fail(f"{field} 为空、过长或格式不正确")
    return value


def validate_batch(value: dict) -> dict:
    if not isinstance(value, dict) or type(value.get("schema_version")) is not int or value["schema_version"] != 1:
        fail("不支持的消息契约版本，需要 schema_version: 1")
    source = value.get("source")
    if source not in ("wechat", "demo"):
        fail("不支持的数据来源")
    account = string(value.get("account_id"), "来源账号", 256, True)
    stream = string(value.get("stream_id"), "数据流", 256, True)
    cursor = value.get("cursor")
    if cursor is not None and (type(cursor) is not int or not 0 <= cursor <= 9_007_199_254_740_991):
        fail("进度必须是非负安全整数")
    items = value.get("records")
    if not isinstance(items, list) or len(items) > MAX_RECORDS:
        fail("records 必须是数组，且单次最多 10,000 条")
    records = []
    for item in items:
        if not isinstance(item, dict):
            fail("消息必须是对象")
        record = {key: string(item.get(key), key, limit, required) for key, limit, required in [
            ("source_id", 256, True), ("conversation_id", 256, True),
            ("conversation_name", 256, False), ("title", 512, False), ("text", 100_000, False),
        ]}
        if item.get("kind") not in KINDS:
            fail("不支持的消息类型")
        record["kind"] = item["kind"]
        try:
            timestamp = datetime.fromisoformat(item["occurred_at"].replace("Z", "+00:00"))
            if timestamp.tzinfo is None:
                fail("消息时间必须带时区")
            record["occurred_at"] = timestamp.astimezone(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
        except (KeyError, TypeError, ValueError, AttributeError):
            fail("消息时间必须是带时区的 ISO 8601 时间")
        url = item.get("url")
        if url is not None:
            string(url, "链接", 4096)
            try:
                parsed = urlsplit(url)
                if parsed.scheme not in ("http", "https") or not parsed.netloc or any(ord(c) < 32 for c in url):
                    fail("仅支持完整的 HTTP 或 HTTPS 链接")
            except ValueError:
                fail("链接格式不正确")
        record["url"] = url
        if type(item.get("saved", False)) is not bool:
            fail("收藏状态必须是布尔值")
        record["saved"] = item.get("saved", False)
        if 'details' in item:
            import json
            details=item['details']
            if details is not None and not isinstance(details,dict):
                fail('来源详情必须是对象')
            if len(json.dumps(details,ensure_ascii=False).encode())>12_000_000:
                fail('原始记录超过保全上限')
            record['details']=details
        records.append(record)
    return dict(schema_version=1, source=source, account_id=account, stream_id=stream, cursor=cursor, records=records)
