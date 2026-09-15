import unittest
from unittest.mock import patch
from lookwechat_collector.protocol import automatic_status


class AutomaticStatusTests(unittest.TestCase):
    @patch('lookwechat_collector.protocol.sys.platform', 'win32')
    @patch('lookwechat_collector.protocol.processes', return_value=[])
    def test_no_process_waits_without_claiming_ingestion(self, processes):
        result = automatic_status()
        self.assertEqual(result['state'], 'waiting')
        self.assertEqual(result['inserted'], 0)

    @patch('lookwechat_collector.protocol.sys.platform', 'win32')
    @patch('lookwechat_collector.protocol.processes', return_value=[{'pid': 123, 'version': '4.1.13.12'}])
    def test_running_is_not_authenticated_or_imported(self, processes):
        result = automatic_status()
        self.assertEqual(result['state'], 'blocked')
        self.assertIn('未导入', result['message'])
        self.assertEqual(result['scanned'], 0)
        self.assertFalse(result['has_more'])
