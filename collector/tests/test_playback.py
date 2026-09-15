import io
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import av
import pysilk
from lookwechat_collector.playback import voice_blob,decode_voice,prepare_video,stream_media
from lookwechat_collector.records import CollectorError
from lookwechat_collector.live_import import normalize_live,AssetIndex,message_rows

class PlaybackTests(unittest.TestCase):
    def test_voice_identity_is_account_database_and_conversation_scoped(self):
        c=sqlite3.connect(':memory:')
        c.executescript('CREATE TABLE Name2Id(user_name TEXT); CREATE TABLE VoiceInfo(chat_name_id,svr_id INTEGER,local_id INTEGER,create_time INTEGER,voice_data BLOB);')
        c.executemany('INSERT INTO Name2Id VALUES(?)',[('room-a',),('room-b',)])
        c.executemany('INSERT INTO VoiceInfo VALUES(?,?,?,?,?)',[(1,9007199254740999,3,7,b'a'),(2,9007199254740999,3,7,b'b')])
        self.assertEqual(voice_blob(c,'room-a','9007199254740999','3','7'),b'a')
        self.assertEqual(voice_blob(c,'room-b','0','3','7'),b'b')
        self.assertIsNone(voice_blob(c,'room-a','0','3','8'))
        self.assertIsNone(voice_blob(c,'unknown','9007199254740999','3','7'))
        c.close()

    def test_real_silk_decoder_roundtrip_authored_silence(self):
        silk=io.BytesIO();pysilk.encode(io.BytesIO(bytes(48000)),silk,24000,24000)
        data,meta=decode_voice(silk.getvalue())
        self.assertAlmostEqual(meta['duration'],1,delta=.1)
        with av.open(data) as c:self.assertGreater(sum(1 for _ in c.decode(audio=0)),0)
        data.close()
        with self.assertRaises(CollectorError):decode_voice(b'not audio')

    def test_video_conversion_preserves_all_frames_and_can_seek(self):
        with tempfile.TemporaryDirectory() as directory:
            path=Path(directory)/'authored.mp4'
            with av.open(str(path),'w') as c:
                stream=c.add_stream('mpeg4',rate=10);stream.width=64;stream.height=64;stream.pix_fmt='yuv420p'
                for i in range(10):
                    frame=av.VideoFrame(64,64,'yuv420p')
                    for plane in frame.planes:plane.update(bytes([100])*plane.buffer_size)
                    for packet in stream.encode(frame):c.mux(packet)
                for packet in stream.encode():c.mux(packet)
            media,meta=prepare_video(path)
            self.assertTrue(meta['transcoded'])
            with av.open(media) as c:
                self.assertEqual(c.streams.video[0].codec_context.name,'h264')
                self.assertEqual(sum(1 for _ in c.decode(video=0)),10)
                c.seek(0);self.assertIsNotNone(next(c.decode(video=0),None))
            media.close()
            from lookwechat_collector.visuals import decode_local
            cover=decode_local(path,[])
            self.assertTrue(cover['video_cover']);self.assertGreater(cover['width'],0)

    def test_cover_is_never_video_and_old_download_is_rescanned(self):
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory);(root/'msg').mkdir();hash='a'*32
            (root/'msg'/f'{hash}.jpg').write_bytes(b'cover')
            row=normalize_live(dict(local_id=1,local_type=43,message_content=hash),'room',{})
            AssetIndex(root).attach(row,hash)
            self.assertEqual(row['details']['attachment_status'],'missing')
            (root/'msg'/f'{hash}.mp4').write_bytes(b'video')
            AssetIndex(root).attach(row,hash)
            self.assertEqual(len(row['details']['attachments']),1)
            self.assertTrue(row['details']['attachments'][0]['locator'].endswith('.mp4'))
        c=sqlite3.connect(':memory:');table='Msg_'+'a'*32
        c.execute(f'CREATE TABLE {table}(local_id INTEGER,local_type INTEGER)')
        c.executemany(f'INSERT INTO {table} VALUES(?,?)',[(1,43),(2,34),(3,49),(4,1),(120,1)])
        self.assertEqual([r[0] for r in message_rows(c,table,120)],[1,2,3,120]);c.close()

    @patch('lookwechat_collector.playback.main_processes',return_value=[{'pid':1}])
    @patch('lookwechat_collector.playback.mapped_accounts',return_value=[Path('authorized')])
    def test_rejects_another_account_before_reading(self,*_):
        with self.assertRaises(CollectorError):stream_media({'account_id':'other','kind':'video'},lambda *_:None,lambda _:None)

class RichTests(unittest.TestCase):
    def parse(self,sub,xml):return normalize_live(dict(local_id=1,local_type=(sub<<32)|49,message_content=xml),'synthetic-room',{})
    def test_quote_and_nested_forward_are_inert_and_bounded(self):
        row=self.parse(57,'<msg><appmsg><title>人工回复[微笑]</title><refermsg><displayname>甲</displayname><content>&lt;b&gt;人工内容&lt;/b&gt;</content><svrid>9007199254740999</svrid><type>1</type></refermsg></appmsg></msg>')
        self.assertEqual(row['details']['rich']['source_id'],'9007199254740999')
        self.assertEqual(row['text'],'人工回复[微笑]')
        row=self.parse(19,'<msg><appmsg><recorditem><![CDATA[<recordinfo><datalist><dataitem datatype="1"><sourcename>甲</sourcename><datadesc>人工聊天</datadesc></dataitem><dataitem datatype="2"><fullmd5>'+'a'*32+'</fullmd5></dataitem></datalist></recordinfo>]]></recorditem></appmsg></msg>')
        items=row['details']['rich']['items'];self.assertEqual(items[0]['text'],'人工聊天');self.assertEqual(items[1]['kind'],'image')
        self.assertEqual(items[1]['hashes'],['a'*32])

    def test_location_and_redpacket_do_not_invent_missing_amount(self):
        row=normalize_live(dict(local_id=2,local_type=48,message_content='<msg><location x="1.2" y="3.4" label="人工地址" poiname="人工位置"/></msg>'),'synthetic',{})
        self.assertEqual(row['text'],'人工地址')
        red=self.parse(2001,'<msg><appmsg><wcpayinfo><sendertitle>人工祝福</sendertitle></wcpayinfo></appmsg></msg>')
        self.assertEqual(red['title'],'人工祝福');self.assertNotIn('amount',red['details']['rich'])

    def test_committed_display_upgrade_preserves_raw_identity_and_waits_for_ack(self):
        import json
        from lookwechat_collector.rich_messages import repair_display_metadata
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory)/'synthetic';root.mkdir();db=root/'library.sqlite3'
            source={'local_id':'1','local_type':str((57<<32)|49),'message_content':'<msg><appmsg><title>人工回复</title><refermsg><type>1</type><displayname>甲</displayname><content>人工原文</content></refermsg></appmsg></msg>'}
            record=normalize_live(source,'room',{});record['details'].pop('display_version');record['details'].pop('rich')
            c=sqlite3.connect(db);c.execute('CREATE TABLE records(source,account_id,stream_id,payload)')
            c.execute('INSERT INTO records VALUES(?,?,?,?)',('wechat','synthetic','message_0.db:synthetic',json.dumps(record)));c.commit();c.close()
            events=[];acks=[]
            def emit(event,value):events.append((event,value));return len(events)
            repair_display_metadata({'library_path':str(db)},root,emit,acks.append)
            batch=next(value for event,value in events if event=='batch')
            self.assertEqual(batch['records'][0]['details']['raw'],record['details']['raw'])
            self.assertEqual(batch['records'][0]['details']['rich']['text'],'人工原文')
            self.assertEqual(batch['records'][0]['source_id'],'1');self.assertNotIn('cursor',batch)
            self.assertEqual(len(acks),1)
