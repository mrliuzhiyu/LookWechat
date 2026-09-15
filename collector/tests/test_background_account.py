import unittest
from pathlib import Path
from unittest.mock import patch
from lookwechat_collector.live_import import stream_live
from lookwechat_collector.visuals import stream_visuals

class BackgroundAccountTests(unittest.TestCase):
    def test_background_channels_stop_when_current_mapping_is_not_unique(self):
        for module,stream in [('live_import',stream_live),('visuals',stream_visuals)]:
            for roots in ([],[Path('authored-one'),Path('authored-two')]):
                events=[]
                with self.subTest(module=module,accounts=len(roots)), \
                     patch(f'lookwechat_collector.{module}.main_processes',return_value=[{'pid':1}]), \
                     patch(f'lookwechat_collector.{module}.mapped_accounts',return_value=roots) as mapped, \
                     patch(f'lookwechat_collector.{module}.discover_wcdb_keys',side_effect=AssertionError('must not read ambiguous accounts')):
                    stream({},lambda event,value:events.append((event,value)),lambda _:None)
                    mapped.assert_called_once_with([1])
                    self.assertEqual(events[-1][0],'end')
                    self.assertEqual(events[-1][1]['state'],'waiting')
