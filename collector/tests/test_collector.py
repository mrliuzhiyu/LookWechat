import copy
import hashlib
import json
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "collector"))
from lookwechat_collector.records import CollectorError, validate_batch
from lookwechat_collector.parser import normalize_message, decode_content
from lookwechat_collector.sources import import_json, import_snapshot


class CollectorTests(unittest.TestCase):
    def test_compressed_message_has_a_hard_output_limit(self):
        import zstandard
        with self.assertRaises(CollectorError) as ctx:
            decode_content(zstandard.ZstdCompressor().compress(b"x" * 1_000_001))
        self.assertEqual(ctx.exception.code, "RECORD_TOO_LARGE")

    def test_contract_and_schema_fail_closed(self):
        value = json.loads((ROOT / "fixtures/demo.json").read_text(encoding="utf-8"))
        self.assertEqual(len(validate_batch(value)["records"]), 6)
        for field, invalid in [("url", "javascript:alert(1)"), ("occurred_at", "2026-09-10T10:00:00"), ("saved", "yes")]:
            changed = copy.deepcopy(value)
            changed["records"][0][field] = invalid
            with self.assertRaises(CollectorError):
                validate_batch(changed)

    def test_article_and_compressed_text(self):
        import zstandard
        row = dict(local_id=1, server_id=9000000000000000001, local_type=1, create_time=1789000000,
            message_content=zstandard.ZstdCompressor().compress("中文搜索".encode()))
        record = normalize_message(row)
        self.assertEqual(record["text"], "中文搜索")
        self.assertEqual(record["source_id"], "9000000000000000001")
        row.update(local_type=(5 << 32) | 49, message_content='<msg><appmsg><title>文章</title><type>5</type><url>https://example.com</url></appmsg></msg>')
        self.assertEqual(normalize_message(row)["kind"], "link")
        row["message_content"] = '<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///secret">]><msg>&xxe;</msg>'
        self.assertEqual(normalize_message(row)["kind"], "other")

    def test_plain_snapshot_includes_wal_without_mutating_source(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "message_0.db"
            table = "Msg_" + hashlib.md5(b"filehelper").hexdigest()
            writer = sqlite3.connect(path)
            writer.execute("PRAGMA journal_mode=WAL")
            writer.execute("PRAGMA wal_autocheckpoint=0")
            writer.execute(f'CREATE TABLE "{table}" (local_id INTEGER, server_id INTEGER, local_type INTEGER, message_content TEXT, create_time INTEGER)')
            writer.execute(f'INSERT INTO "{table}" VALUES(1, 11, 1, ?, 1789000000)', ("只在 WAL 的消息",))
            writer.commit()
            first = import_snapshot(path, "test-account")[0]
            second = import_snapshot(path, "test-account")[0]
            self.assertEqual(first, second)
            self.assertEqual(first["records"][0]["text"], "只在 WAL 的消息")
            self.assertEqual(writer.execute(f'SELECT count(*) FROM "{table}"').fetchone()[0], 1)
            writer.close()

    def test_encrypted_and_unknown_schema_are_not_empty_success(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "encrypted.db"
            path.write_bytes(b"encrypted bytes")
            with self.assertRaises(CollectorError) as ctx:
                import_snapshot(path, "test")
            self.assertEqual(ctx.exception.code, "ENCRYPTED_DATABASE")
            plain = Path(tmp) / "plain.db"
            conn = sqlite3.connect(plain)
            conn.execute("CREATE TABLE unrelated (id INTEGER)")
            conn.close()
            with self.assertRaises(CollectorError) as ctx:
                import_snapshot(plain, "test")
            self.assertEqual(ctx.exception.code, "UNSUPPORTED_SCHEMA")

    def test_protocol_subprocess_and_archive_roundtrip(self):
        command = [sys.executable, str(ROOT / "collector/entry.py")]
        req = dict(protocol_version=1, id="test", method="import_file", path=str(ROOT / "fixtures/demo.json"))
        result = subprocess.run(command, input=json.dumps(req).encode(), capture_output=True, check=True)
        response = json.loads(result.stdout)
        self.assertTrue(response["ok"])
        self.assertEqual(response["id"], "test")
        self.assertEqual(result.stderr, b"")
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "archive.json"
            path.write_text(json.dumps(dict(format="lookwechat.archive", schema_version=1, batches=response["result"])), encoding="utf-8")
            self.assertEqual(import_json(path), response["result"])
        invalid = subprocess.run(command, input=b"not json\n", capture_output=True, check=True)
        self.assertFalse(json.loads(invalid.stdout)["ok"])


if __name__ == "__main__":
    unittest.main()
