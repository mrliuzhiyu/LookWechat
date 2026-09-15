import unittest
from pathlib import Path
from unittest.mock import patch
from lookwechat_collector.protocol import dispatch
from lookwechat_collector.records import CollectorError


class ActiveAccountTests(unittest.TestCase):
    def query(self):
        return dispatch({'protocol_version': 1, 'method': 'active_account'})

    @patch('lookwechat_collector.live_import.main_processes', return_value=[{'pid': 42}])
    @patch('lookwechat_collector.windows_accounts.mapped_accounts')
    def test_requires_unique_mapped_account(self, mapped, processes):
        for roots in ([], [Path('authored_a'), Path('authored_b')]):
            mapped.return_value = roots
            with self.assertRaises(CollectorError):
                self.query()
        mapped.return_value = [Path('authored_current')]
        self.assertEqual(self.query(), {'account_id': 'authored_current'})
        mapped.assert_called_with([42])

    @patch('lookwechat_collector.live_import.main_processes', return_value=[])
    @patch('lookwechat_collector.windows_accounts.mapped_accounts')
    def test_offline_opt_in_does_not_guess_or_allow_multiple_accounts(self, mapped, processes):
        request = {'protocol_version': 1, 'method': 'active_account', 'allow_offline': True}
        mapped.return_value = []
        self.assertEqual(dispatch(request), {'account_id': None})
        mapped.return_value = [Path('authored_a'), Path('authored_b')]
        with self.assertRaises(CollectorError):
            dispatch(request)
        mapped.side_effect = OSError('authored mapping failure')
        with self.assertRaises(OSError):
            dispatch(request)
