import hashlib
import json
from pathlib import Path
import sqlite3
from .records import CollectorError, validate_batch, string
from .parser import normalize_message


def import_json(path: Path) -> list[dict]:
    if path.stat().st_size > 16 * 1024 * 1024:
        raise CollectorError("FILE_TOO_LARGE", "JSON 文件不能超过 16 MB，请分批导入")
    try:
        value = json.loads(path.read_text(encoding="utf-8-sig"))
    except (ValueError, UnicodeError):
        raise CollectorError("INVALID_FORMAT", "文件不是有效的 UTF-8 JSON") from None
    if isinstance(value, dict) and value.get("format") == "lookwechat.archive":
        if value.get("schema_version") != 1:
            raise CollectorError("INVALID_FORMAT", "不支持的归档版本")
        batches = value.get("batches")
    else:
        batches = [value]
    if not isinstance(batches, list) or len(batches) > 100:
        raise CollectorError("INVALID_FORMAT", "归档最多包含 100 个数据流")
    validated = [validate_batch(batch) for batch in batches]
    if sum(len(batch["records"]) for batch in validated) > 10_000:
        raise CollectorError("FILE_TOO_LARGE", "一次最多导入 10,000 条内容，请分批导入")
    return validated


def import_snapshot(path: Path, account_id: str) -> list[dict]:
    """Reads a user-selected, already decrypted snapshot. Never mutates the source DB."""
    account_id = string(account_id, "来源账号", 256, True)
    with path.open("rb") as handle:
        if handle.read(16) != b"SQLite format 3\x00":
            raise CollectorError("ENCRYPTED_DATABASE", "这是加密数据库。当前版本仅支持已解密的 SQLite 快照，实时微信读取尚未开放。")
    table = "Msg_" + hashlib.md5(b"filehelper").hexdigest()
    # Read transaction gives a consistent snapshot, including SQLite-managed plaintext WAL.
    connection = sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True, timeout=5)
    connection.row_factory = sqlite3.Row
    try:
        connection.execute("PRAGMA query_only=ON")
        connection.execute("BEGIN")
        found = connection.execute("SELECT name FROM sqlite_master WHERE type='table' AND name=?", (table,)).fetchone()
        if found is None:
            raise CollectorError("UNSUPPORTED_SCHEMA", "这个快照没有可识别的文件传输助手消息表")
        columns = {row[1] for row in connection.execute(f'PRAGMA table_info("{table}")')}
        required = {"local_id", "server_id", "local_type", "message_content", "create_time"}
        if not required.issubset(columns):
            raise CollectorError("UNSUPPORTED_SCHEMA", "微信消息表结构不支持，未导入任何内容")
        count, size = connection.execute(f'SELECT count(*), coalesce(sum(length(message_content)),0) FROM "{table}"').fetchone()
        if count > 10_000 or size > 16 * 1024 * 1024:
            raise CollectorError("FILE_TOO_LARGE", "快照消息超过导入上限，请先按时间分批导出")
        rows = connection.execute(f'SELECT local_id, server_id, local_type, message_content, create_time FROM "{table}" ORDER BY local_id LIMIT 10001').fetchall()
        if len(rows) > 10_000:
            raise CollectorError("FILE_TOO_LARGE", "快照超过 10,000 条消息，请先按时间分批导出")
        records, total_size = [], 0
        for row in rows:
            record = normalize_message(dict(row))
            if record is not None:
                total_size += len(record["text"].encode("utf-8"))
                if total_size > 16 * 1024 * 1024:
                    raise CollectorError("FILE_TOO_LARGE", "解压后的内容超过 16 MB，请分批导入")
                records.append(record)
        # The shard filename is stable across copying/repeated imports; account disambiguates users.
        return [validate_batch(dict(schema_version=1, source="wechat", account_id=account_id,
            stream_id=f"snapshot:{path.name}", cursor=max((row["local_id"] for row in rows), default=0), records=records))]
    finally:
        connection.close()
