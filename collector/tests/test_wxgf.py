import unittest
from lookwechat_collector.media_crypto import wxgf_hevc_stream


class WxgfTests(unittest.TestCase):
    def test_container_lookalike_is_not_a_base_layer_parameter_set(self):
        marker=b'\0\0\0\1'
        payload=marker+b'\x40\x01vps'+marker+b'\x42\x01sps'+marker+b'\x44\x01pps'+marker+b'\x26\x01frame'
        container=b'wxgf'+marker+b'\x40\xf9container-data'+payload
        self.assertEqual(wxgf_hevc_stream(container),payload)

    def test_missing_parameter_sets_and_wrong_container_fail_closed(self):
        for data in (b'jpeg',b'wxgf'+b'\0\0\0\1\x40\x01'):
            with self.assertRaises(ValueError):wxgf_hevc_stream(data)
