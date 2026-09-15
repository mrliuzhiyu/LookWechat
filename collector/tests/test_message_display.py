import base64, hashlib, io, json, sqlite3, tempfile, unittest
from pathlib import Path
from unittest.mock import patch
from PIL import Image
from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
from lookwechat_collector.live_import import normalize_live
from lookwechat_collector.room_members import fields, room_members
from lookwechat_collector.stickers import sticker_metadata, sticker_url, verified_picture, library_stickers, fetch_sticker

class MessageDisplayTests(unittest.TestCase):
    def test_fast_group_prefix_and_raw_preservation(self):
        for separator in (':\n', ':\r\n'):
            raw = 'synthetic_sender' + separator + '人工正文[LetMeSee]'
            result = normalize_live(dict(local_id=1, local_type=1, _sender='synthetic_sender', message_content=raw), 'synthetic@chatroom', {})
            self.assertEqual(result['text'], '人工正文[LetMeSee]')
            self.assertEqual(result['details']['raw']['message_content'], raw)
        for conversation, sender in [('private', 'synthetic_sender'), ('synthetic@chatroom', 'different_sender')]:
            result = normalize_live(dict(local_id=1, local_type=1, _sender=sender, message_content=raw), conversation, {})
            self.assertEqual(result['text'], raw)

    def test_sticker_identity_survives_normalization(self):
        text = '<msg><emoji md5="' + 'a'*32 + '" /></msg>'
        result = normalize_live(dict(local_id=1, local_type=47, message_content=text), 'synthetic@chatroom', {})
        self.assertEqual(result['details']['sticker_md5'], 'a'*32)
        self.assertEqual(result['details']['raw']['message_content'], text)
        self.assertIsNone(sticker_metadata('<msg><emoji md5="../wrong"/></msg>'))

    def test_sticker_decoding_requires_matching_identity_and_keeps_animation(self):
        image = io.BytesIO()
        Image.new('RGB',(24,24),'white').save(image,format='GIF',save_all=True,append_images=[Image.new('RGB',(24,24),'black')],duration=100,loop=0)
        data=image.getvalue();key=bytes(range(16));metadata={'md5':hashlib.md5(data).hexdigest(),'aeskey':key.hex()}
        for mode in (modes.ECB(), modes.CBC(bytes(16))):
            padding=16-len(data)%16;encryptor=Cipher(algorithms.AES(key),mode).encryptor()
            encrypted=encryptor.update(data+bytes([padding])*padding)+encryptor.finalize()
            result=verified_picture(encrypted,metadata)
            self.assertTrue(result['animated']);self.assertEqual(base64.b64decode(result['data']),data)
        with self.assertRaises(ValueError):verified_picture(data,{'md5':'0'*32})

    def test_sticker_url_scope_and_redirect_revalidation(self):
        self.assertEqual(sticker_url('http://wxapp.tc.qq.com/resource'),'https://wxapp.tc.qq.com/resource')
        self.assertEqual(sticker_url('http://vweixinf.tc.qq.com/resource',source_http=True),'http://vweixinf.tc.qq.com/resource')
        self.assertEqual(sticker_url('https://vweixinf.tc.qq.com/resource',source_http=True),'https://vweixinf.tc.qq.com/resource')
        for url in ['file:///a','http://127.0.0.1/a','https://wxapp.tc.qq.com.evil.test/a','https://user@wxapp.tc.qq.com/a','https://wxapp.tc.qq.com:8080/a']:
            with self.assertRaises(ValueError):sticker_url(url)
        from urllib.error import HTTPError
        with patch('lookwechat_collector.stickers.build_opener') as mock:
            mock.return_value.open.side_effect=HTTPError('https://wxapp.tc.qq.com/a',302,'redirect',{'Location':'http://127.0.0.1/private'},None)
            with self.assertRaises(ValueError):fetch_sticker({'md5':'a'*32,'cdnurl':'https://wxapp.tc.qq.com/a'})
            self.assertEqual(mock.return_value.open.call_count,1)

    def test_recovery_queue_is_account_scoped_and_read_only(self):
        with tempfile.TemporaryDirectory() as directory:
            path=Path(directory)/'library.db'
            with sqlite3.connect(path) as c:
                c.execute('CREATE TABLE records(source,account_id,occurred_at,payload)')
                for account, md5 in [('active','a'*32),('other','b'*32)]:
                    payload=json.dumps({'details':{'message_type':'sticker','raw':{'message_content':'<msg><emoji md5="'+md5+'"/></msg>'}}})
                    c.execute('INSERT INTO records VALUES(?,?,?,?)',('wechat',account,'2026-01-01',payload))
            c.close()
            before=path.read_bytes()
            self.assertEqual(list(library_stickers(path,'active')),['a'*32]);self.assertEqual(path.read_bytes(),before)

    def test_group_name_field_is_not_inviter_identity(self):
        def string(number,value):
            value=value.encode();return bytes([number*8+2,len(value)])+value
        member=string(1,'synthetic')+string(2,'群内昵称')+string(4,'inviter')
        buffer=bytes([10,len(member)])+member
        with sqlite3.connect(':memory:') as c:
            c.execute('CREATE TABLE chat_room(username,ext_buffer)');c.execute('INSERT INTO chat_room VALUES(?,?)',('group@chatroom',buffer))
            self.assertEqual(list(room_members(c)),[{'username':'synthetic','name':'群内昵称','room_id':'group@chatroom'}])
        with self.assertRaises(ValueError):list(fields(b'\x0a\xff'))

    def test_on_demand_recovery_rejects_other_accounts_before_fetch(self):
        from lookwechat_collector.stickers import read_sticker
        from lookwechat_collector.records import CollectorError
        with patch('lookwechat_collector.live_keys.main_processes',return_value=[{'pid':1}]), patch('lookwechat_collector.windows_accounts.mapped_accounts',return_value=[Path('active')]), patch('lookwechat_collector.stickers.fetch_sticker') as fetch:
            with self.assertRaises(CollectorError):read_sticker({'account_id':'other','content':'<msg/>'})
            fetch.assert_not_called()

    def test_historical_sticker_repair_only_adds_reference_and_waits_for_ack(self):
        from lookwechat_collector.stickers import repair_sticker_metadata
        with tempfile.TemporaryDirectory() as directory:
            path=Path(directory)/'library.db'
            c=sqlite3.connect(path);c.execute('CREATE TABLE records(source,account_id,stream_id,payload)')
            raw={'message_content':'<msg><emoji md5="'+'a'*32+'"/></msg>','local_id':'9007199254740993'}
            record={'source_id':'synthetic','conversation_id':'room','text':'表情','saved':True,'details':{'message_type':'sticker','raw':raw,'attachments':[{'locator':'cache/synthetic'}]}}
            c.execute('INSERT INTO records VALUES(?,?,?,?)',('wechat','active','original-stream',json.dumps(record)));c.commit();c.close()
            before=path.read_bytes();events=[];acks=[]
            def emit(event,value):events.append((event,value));return len(events)
            repair_sticker_metadata({'library_path':str(path)},'active',emit,acks.append)
            self.assertEqual(acks,[1]);self.assertEqual(path.read_bytes(),before)
            batch=events[0][1];self.assertEqual(batch['stream_id'],'original-stream');self.assertNotIn('cursor',batch)
            updated=batch['records'][0];self.assertEqual(updated['details'].pop('sticker_md5'),'a'*32);self.assertEqual(updated,record)
