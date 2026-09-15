import hashlib
import hmac
import struct
import unittest
from unittest.mock import patch
from lookwechat_collector.live_keys import page_valid, main_processes, discover_keys, discover_wcdb_keys, discover_image_config
from lookwechat_collector.records import CollectorError


class LiveKeyValidationTests(unittest.TestCase):
    def test_full_page_mac_rejects_wrong_key_number_salt_and_tampering(self):
        # Authored SQLCipher 4-shaped ciphertext, no WeChat data or live keys.
        key=bytes(range(32))
        salt=bytes(range(16))
        content=salt+bytes((i*17)%256 for i in range(4016))
        mac_key=hashlib.pbkdf2_hmac('sha512',key,bytes(b^0x3a for b in salt),2,32)
        page=content+hmac.new(mac_key,content[16:]+struct.pack('<I',1),'sha512').digest()
        self.assertTrue(page_valid(page,1,key,salt))
        self.assertFalse(page_valid(page,2,key,salt))
        self.assertFalse(page_valid(page,1,b'x'*32,salt))
        self.assertFalse(page_valid(page,1,key,b'x'*16))
        tampered=bytearray(page);tampered[200]^=1
        self.assertFalse(page_valid(tampered,1,key,salt))
        self.assertFalse(page_valid(page[:-1],1,key,salt))

    @patch('lookwechat_collector.live_keys.sys.platform','linux')
    def test_non_windows_does_not_access_native_memory(self):
        self.assertEqual(main_processes(),[])
        with self.assertRaises(CollectorError):discover_keys([1])

    def test_wcdb_candidates_always_require_database_authentication(self):
        marker=b'com.Tencent.WCDB.Config.Cipher'
        mask=bytes.fromhex('d2c7442458020000004889442450488b450048844c2448488944254048584c24')
        key=bytes(range(32)); literal=b"x'"+key.hex().encode()+b"'"
        blob=bytes(b^mask[i%len(mask)] for i,b in enumerate(literal))
        def scan(pids,seconds,visitor):
            def read(pointer,length):
                blocks={0x20000:struct.pack('<QQQQ',0x10000,len(marker),0,0x30000),
                        0x30088:struct.pack('<QQQ',0,0x40000,len(blob)),0x40000:blob}
                return blocks.get(pointer,b'')[:length]
            visitor(0x10000,marker,read)
            visitor(0x20000,struct.pack('<QQ',0x10000,len(marker)),read)
            return set(),[]
        with patch('lookwechat_collector.live_keys.discover_keys',scan), patch('lookwechat_collector.live_keys.verified_keys',return_value={}) as verify:
            result,report=discover_wcdb_keys(1,[])
            self.assertEqual(result,{})
            self.assertEqual(report['candidate_count'],1)
            verify.assert_called_once_with({key},[])

    def test_image_config_rejects_a_different_account(self):
        def scan(pids,seconds,visitor):
            blocks={0x20000:b'global_config'+bytes(3)+struct.pack('<QQ',13,15),
                    0x20000+16-0x138:struct.pack('<Q',0x30000),
                    0x30068:struct.pack('<Q',0x40000),
                    0x40048:b'example'+bytes(9)+struct.pack('<QQ',7,15),
                    0x40040:struct.pack('<I',123)}
            visitor(0x20000,b'global_config',lambda p,n:blocks.get(p,b'')[:n])
            return set(),[]
        with patch('lookwechat_collector.live_keys.discover_keys',scan):
            keys,_=discover_image_config(1,'different_account')
            self.assertEqual(keys,set())
            keys,_=discover_image_config(1,'example_suffix')
            self.assertEqual(keys,{(hashlib.md5(b'123example').hexdigest()[:16].encode(),123)})
