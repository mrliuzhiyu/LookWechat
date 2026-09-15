import io,unittest,hashlib
from PIL import Image
from lookwechat_collector.visuals import decode_picture,visual_key,avatar_url

class VisualTests(unittest.TestCase):
    def test_identity_is_scoped_to_account_and_locator(self):
        self.assertEqual(visual_key('account','avatar/person'),hashlib.sha256(b'account\0avatar/person').hexdigest())
        self.assertNotEqual(visual_key('a','bc'),visual_key('ab','c'))

    def test_native_animation_is_preserved_and_avatar_is_separate(self):
        import base64
        output=io.BytesIO()
        Image.new('RGB',(32,24),'white').save(output,format='GIF',save_all=True,append_images=[Image.new('RGB',(32,24),'black')],duration=[100,200],loop=0)
        data=output.getvalue();picture=decode_picture(data)
        self.assertEqual(base64.b64decode(picture['data']),data)
        self.assertEqual(picture['extension'],'gif');self.assertTrue(picture['animated']);self.assertFalse(picture['first_frame'])
        avatar=decode_picture(data,avatar=True)
        self.assertEqual(avatar['extension'],'webp')
        self.assertEqual((picture['width'],picture['height']),(32,24))

    def test_avatar_requests_are_limited_to_source_cdn(self):
        self.assertEqual(avatar_url('http://wx.qlogo.cn/test?x=1'),'https://wx.qlogo.cn/test?x=1')
        for value in ('file:///secret','http://127.0.0.1/a','https://wx.qlogo.cn.evil.test/a','https://user@wx.qlogo.cn/a','https://wx.qlogo.cn:8080/a'):
            with self.assertRaises(ValueError):avatar_url(value)

    def test_unknown_bytes_are_not_a_successful_image(self):
        with self.assertRaises(Exception):decode_picture(b'not an image')

    def test_large_still_source_keeps_dimensions_in_display_copy(self):
        output=io.BytesIO();Image.new('RGB',(32,24),'white').save(output,format='JPEG')
        picture=decode_picture(output.getvalue()+bytes(14_000_000))
        self.assertEqual((picture['width'],picture['height']),(32,24))
        self.assertEqual(picture['extension'],'webp')
        self.assertFalse(picture['animated'])

    def test_old_images_are_revisited_after_new_original_is_downloaded(self):
        import sqlite3
        from lookwechat_collector.live_import import message_rows
        table='Msg_'+'a'*32
        with sqlite3.connect(':memory:') as connection:
            connection.execute(f'CREATE TABLE {table}(local_id INTEGER,local_type INTEGER)')
            connection.executemany(f'INSERT INTO {table} VALUES(?,?)',[(1,1),(2,3),(3,47),(190,1),(201,1)])
            self.assertEqual([r[0] for r in message_rows(connection,table,200)],[2,3,190,201])

if __name__=='__main__':unittest.main()
