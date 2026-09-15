import base64
from pathlib import Path
import tempfile
import sqlite3
import unittest
from unittest.mock import patch

from lookwechat_collector.live_import import normalize_live, AssetIndex, stream_live, read_database
from lookwechat_collector.live_assets import checked_path, read_asset
from lookwechat_collector.records import CollectorError, validate_batch


class LiveImportTests(unittest.TestCase):
    def test_document_hash_extension_and_forward_identity(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp);(root/'msg').mkdir()
            (root/'msg'/('a'*32+'.pdf')).write_bytes(b'%PDF-authored')
            (root/'msg'/'same.pdf').write_bytes(b'unrelated')
            index=AssetIndex(root)
            row=dict(kind='file',title='same.pdf',conversation_id='test',source_id='1',details={})
            index.attach(row,'a'*32)
            self.assertEqual(row['details']['attachments'][0]['locator'],'msg/'+'a'*32+'.pdf')
            child=dict(kind='file',title='same.pdf',hashes=['a'*32])
            parent=dict(kind='other',details={'rich':{'type':'forward','items':[child]}})
            index.attach(parent,'')
            self.assertEqual(child['attachments'][0]['locator'],row['details']['attachments'][0]['locator'])
            unlinked=dict(kind='file',title='same.pdf',conversation_id='test',source_id='2',details={})
            index.attach(unlinked,'')
            self.assertEqual(unlinked['details']['attachment_status'],'missing')

    def test_binary_in_declared_text_column_is_lossless(self):
        source=sqlite3.connect(':memory:')
        source.execute('CREATE TABLE SnsTimeLine(tid INTEGER,content TEXT)')
        source.execute("INSERT INTO SnsTimeLine VALUES(1,cast(x'ff0010' as text))")
        source.commit();plain=source.serialize();source.close()
        with patch('lookwechat_collector.live_import.read_stable_snapshot',return_value=(b'',b'',{})), patch('lookwechat_collector.live_import.decrypt_snapshot',return_value=(plain,{})):
            connection=read_database(Path('synthetic'),b'')
            row=dict(connection.execute('SELECT * FROM SnsTimeLine').fetchone())
            self.assertEqual(row['content'],b'\xff\x00\x10')
            normalized=normalize_live(row,'synthetic',{},'moments')
            self.assertEqual(base64.b64decode(normalized['details']['raw']['content']['base64']),b'\xff\x00\x10')
            connection.close()

    def test_raw_system_binary_and_64_bit_identity_survive(self):
        row = dict(local_id=17, server_id=9223372036854775806, local_type=10000,
                   create_time=1700000000, message_content='人工系统消息', packed_info_data=b'\x00\xff')
        record = normalize_live(row, 'test-room', {})
        self.assertEqual(record['title'], '系统消息')
        self.assertEqual(record['details']['raw']['server_id'], '9223372036854775806')
        self.assertEqual(base64.b64decode(record['details']['raw']['packed_info_data']['base64']), b'\x00\xff')
        batch = validate_batch(dict(schema_version=1,source='wechat',account_id='synthetic',stream_id='test',records=[record]))
        self.assertEqual(batch['records'][0]['details'], record['details'])

    def test_origin_saved_and_unknown_time_are_explicit(self):
        record = normalize_live(dict(local_id=1,type=1,content='<fav><desc>人工收藏</desc></fav>'), 'favorite', {}, 'favorite')
        self.assertTrue(record['details']['source_saved'])
        self.assertFalse(record['saved'])
        self.assertFalse(record['details']['timestamp_known'])
        self.assertEqual(record['text'], '人工收藏')

    def test_xml_links_are_safe_and_unknown_types_are_retained(self):
        record = normalize_live(dict(local_id=2,local_type=49,message_content='<msg><appmsg><type>5</type><title>人工链接</title><url>javascript:alert(1)</url></appmsg></msg>'), 'test', {})
        self.assertIsNone(record['url'])
        unknown = normalize_live(dict(local_id=3,local_type=999,message_content='unknown'), 'test', {})
        self.assertEqual(unknown['kind'], 'other')
        self.assertIn('raw', unknown['details'])

    def test_attachment_requires_identity_and_rejects_escape(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp); (root/'msg').mkdir()
            (root/'msg'/'same-title.pdf').write_bytes(b'fake')
            (root/'msg'/('a'*32+'.dat')).write_bytes(b'fake')
            index = AssetIndex(root)
            record = normalize_live(dict(local_id=1,local_type=3,message_content='same-title.pdf'), 'test', {})
            index.attach(record, 'same-title.pdf')
            self.assertEqual(record['details']['attachment_status'], 'missing')
            index.attach(record, 'a'*32)
            self.assertEqual(len(record['details']['attachments']), 1)
            self.assertTrue(checked_path(root, 'msg/'+'a'*32+'.dat').is_file())
            for locator in ('../escape', str(root/'msg'/'same-title.pdf'), '.', 'msg/../../escape'):
                with self.assertRaises((CollectorError,IndexError)):
                    checked_path(root, locator)

    @patch('lookwechat_collector.live_assets.mapped_accounts', return_value=[Path('synthetic-account')])
    @patch('lookwechat_collector.live_assets.main_processes', return_value=[{'pid':1}])
    def test_different_account_cannot_read_assets(self, *_):
        with self.assertRaises(CollectorError):read_asset({'account_id':'another-account','locators':['msg/a.pdf']})

    @patch('lookwechat_collector.live_assets.main_processes', return_value=[{'pid':1}])
    def test_document_read_requires_unique_current_mapping_and_preserves_missing(self, *_):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp)/'synthetic-account';(root/'msg').mkdir(parents=True)
            (root/'msg'/'authored.pdf').write_bytes(b'%PDF-authored')
            request={'account_id':root.name,'locators':['msg/authored.pdf']}
            with patch('lookwechat_collector.live_assets.mapped_accounts',return_value=[root]):
                self.assertEqual(read_asset(request)['size'],13)
                with self.assertRaises(CollectorError) as caught:
                    read_asset({**request,'locators':['msg/missing.pdf']})
                self.assertEqual(caught.exception.code,'ASSET_MISSING')
            for mapped in ([],[root,Path(temp)/'another-account']):
                with patch('lookwechat_collector.live_assets.mapped_accounts',return_value=mapped):
                    with self.assertRaises(CollectorError) as caught:read_asset(request)
                    self.assertEqual(caught.exception.code,'ACCOUNT_UNAVAILABLE')

    @patch('lookwechat_collector.live_import.batches_for_account')
    @patch('lookwechat_collector.live_import.mapped_accounts', return_value=[Path('synthetic')])
    @patch('lookwechat_collector.live_import.main_processes', return_value=[{'pid':1}])
    def test_missing_ack_stops_before_next_batch(self, _processes, _roots, batches):
        advanced=[]
        def generate(*args):
            yield {'records':[{}]}
            advanced.append(True)
            yield {'records':[{}]}
        batches.side_effect=generate
        events=[]
        def emit(event,result):events.append(event);return len(events)
        def reject(seq):raise CollectorError('ACK_FAILED','synthetic')
        with self.assertRaises(CollectorError):stream_live({},emit,reject)
        self.assertEqual(advanced,[])
        self.assertNotIn('end',events)


if __name__ == '__main__':unittest.main()
