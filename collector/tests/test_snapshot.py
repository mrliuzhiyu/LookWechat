from pathlib import Path
import struct
import tempfile
import unittest

from lookwechat_collector.snapshot import read_stable_snapshot
from lookwechat_collector.sqlcipher import wal_checksum


class SnapshotTests(unittest.TestCase):
    def test_quiescent_source_remains_unchanged(self):
        with tempfile.TemporaryDirectory() as temporary:
            path=Path(temporary)/'source.db'
            path.write_bytes(bytes(4096))
            data,wal,report=read_stable_snapshot(path)
            self.assertEqual(data,path.read_bytes())
            self.assertEqual(wal,b'')
            self.assertTrue(report['double_read_stable'])
            self.assertFalse(report['wal_index_checked'])
            self.assertEqual(list(Path(temporary).iterdir()),[path])

    def test_wal_index_declared_missing_commit_is_rejected(self):
        with tempfile.TemporaryDirectory() as temporary:
            path=Path(temporary)/'source.db';path.write_bytes(bytes(4096))
            header=bytearray(40)
            struct.pack_into('<I',header,0,3007000)
            header[12]=1
            struct.pack_into('<I',header,16,1)
            checksum=struct.pack('<II',*wal_checksum(header))
            shm=bytes(header)+checksum
            Path(str(path)+'-shm').write_bytes(shm*2)
            with self.assertRaises(ValueError):read_stable_snapshot(path,attempts=1)
            struct.pack_into('<I',header,16,0)
            shm=bytes(header)+struct.pack('<II',*wal_checksum(header))
            Path(str(path)+'-shm').write_bytes(shm*2)
            self.assertTrue(read_stable_snapshot(path)[2]['wal_index_checked'])
            Path(str(path)+'-shm').write_bytes(shm+bytes(48))
            with self.assertRaises(ValueError):read_stable_snapshot(path,attempts=1)
