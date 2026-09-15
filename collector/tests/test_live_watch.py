import hashlib
import sqlite3
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from lookwechat_collector.live_watch import new_batches,stream_watch
from lookwechat_collector.sqlcipher import PageCache,decrypt_snapshot
from lookwechat_collector.records import CollectorError
from test_crypto import KEY,authored_page,encrypt_page,make_wal
from lookwechat_collector.windows_accounts import account_for_mapping


class WatchTests(unittest.TestCase):
    def test_mapped_account_requires_exact_volume_directory_and_database(self):
        prefix='\\Device\\HarddiskVolume3\\Users\\test\\xwechat_files\\synthetic\\db_storage\\'
        candidates={prefix:'synthetic'}
        self.assertEqual(account_for_mapping(prefix.upper()+'message\\MESSAGE_0.DB-SHM',candidates),'synthetic')
        self.assertIsNone(account_for_mapping(prefix.replace('Volume3','Volume4')+'message_0.db-shm',candidates))
        self.assertIsNone(account_for_mapping(prefix.replace('synthetic\\','synthetic-other\\')+'message_0.db-shm',candidates))
        self.assertIsNone(account_for_mapping(prefix.replace('db_storage\\','db_storage-other\\')+'message_0.db-shm',candidates))
        self.assertIsNone(account_for_mapping(prefix+'image.dat',candidates))

    def test_page_cache_only_reuses_authenticated_identical_pages(self):
        cache=PageCache(max_pages=1)
        database=encrypt_page(authored_page(1),1)+encrypt_page(authored_page(2),2)
        first,_=decrypt_snapshot(database,b'',KEY,cache)
        again,_=decrypt_snapshot(database,b'',KEY,cache)
        self.assertEqual(first,again);self.assertEqual(len(cache.pages),1)
        modified=bytearray(authored_page(2));modified[100]=42
        wal=make_wal([(2,2,encrypt_page(modified,2))])
        updated,_=decrypt_snapshot(database,wal,KEY,cache)
        self.assertEqual(updated[4096:],modified)
        bad=bytearray(database);bad[100]^=1
        with self.assertRaises(ValueError):decrypt_snapshot(bad,b'',KEY,cache)
        with self.assertRaises(ValueError):decrypt_snapshot(database,b'',bytes(32),cache)

    def test_tail_only_returns_new_ids_in_bounded_batches(self):
        c=sqlite3.connect(':memory:');c.row_factory=sqlite3.Row
        c.execute('CREATE TABLE Name2Id(user_name TEXT)');c.execute("INSERT INTO Name2Id VALUES('synthetic')")
        table='Msg_'+hashlib.md5(b'synthetic').hexdigest()
        c.execute(f'CREATE TABLE {table}(local_id INTEGER,local_type INTEGER,message_content TEXT,create_time INTEGER,real_sender_id INTEGER)')
        c.executemany(f'INSERT INTO {table} VALUES(?,1,\'人工消息\',1789000000,1)',[(i,) for i in range(1,451)])
        batches=list(new_batches(c,'message_0.db','test-account',{f'test-account|message_0.db:{table}':240}))
        self.assertEqual([len(b['records']) for b in batches],[200,10]);self.assertEqual(batches[-1]['cursor'],450)
        self.assertEqual(batches[0]['records'][0]['source_id'],'241');c.close()

    def test_account_change_stops_before_reading_any_database(self):
        with TemporaryDirectory() as temp:
            root=Path(temp);(root/'db_storage').mkdir();path=root/'db_storage/message_0.db';path.write_bytes(b'synthetic')
            with patch('lookwechat_collector.live_watch.main_processes',return_value=[{'pid':1}]),patch('lookwechat_collector.live_watch.active_accounts',side_effect=[[root],[]]),patch('lookwechat_collector.live_watch.discover_wcdb_keys',return_value=({path:b'key'},{})),patch('lookwechat_collector.live_watch.read_database') as read:
                events=[];stream_watch({},lambda e,r:events.append((e,r)),lambda seq:None)
                read.assert_not_called();self.assertEqual(events[-1][1]['state'],'waiting')

    def test_failed_ack_never_reads_the_next_batch(self):
        with TemporaryDirectory() as temp:
            root=Path(temp);(root/'db_storage').mkdir();path=root/'db_storage/message_0.db';path.write_bytes(b'synthetic')
            advanced=[]
            def batches(*args):
                yield {'stream_id':'test','cursor':1,'records':[{}]}
                advanced.append(True)
            def reject(seq):raise CollectorError('ACK_FAILED','人工失败')
            with patch('lookwechat_collector.live_watch.main_processes',return_value=[{'pid':1}]),patch('lookwechat_collector.live_watch.active_accounts',return_value=[root]),patch('lookwechat_collector.live_watch.discover_wcdb_keys',return_value=({path:b'key'},{})),patch('lookwechat_collector.live_watch.read_database'),patch('lookwechat_collector.live_watch.new_batches',side_effect=batches):
                with self.assertRaises(CollectorError):stream_watch({},lambda e,r:1,reject)
                self.assertEqual(advanced,[])
