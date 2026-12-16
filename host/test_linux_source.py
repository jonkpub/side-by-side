"""Pure policy and lifecycle checks. No GI calls or live sources required."""
import time
import unittest
from unittest.mock import MagicMock, patch
from linux_source import Share, window_target


class SourceChecks(unittest.TestCase):
    def test_only_one_window(self):
        for bad in [[], [(1, {})], [(2, {'source_type': 1})], [(3, {'source_type': 4})],
                    [(9, {'source_type': 2, 'position': (0, 0)})],
                    [(4, {'source_type': 2})] * 2]:
            with self.assertRaises(ValueError):
                window_target(5, bad)

    def test_serial_and_legacy_window(self):
        old = [(3, {'source_type': 2})]
        with self.assertRaises(ValueError):
            window_target(2, old)
        with self.assertRaises(ValueError):
            window_target(6, old)
        self.assertEqual(window_target(5, old), ('path', '3'))
        self.assertEqual(window_target(6, [(4, {'source_type': 2, 'pipewire-serial': 2**45})]),
                         ('target-object', str(2**45)))

    def setup_stream(self):
        s = Share.__new__(Share)
        s.win = s.preview = MagicMock()
        s.bus = s.pipe = s.Gst = MagicMock()
        s.stopped = s.partial = False
        s.request = s.session = None
        s.loop = MagicMock()
        s.check_login = MagicMock()
        s.parent = 123
        s.expires = time.monotonic() + 60
        s.last_frame = time.monotonic()
        s.recheck = 0
        s.pending = b'pending frame\n'
        return s

    @patch('linux_source.os.getppid', return_value=123)
    @patch('linux_source.os.close')
    @patch('linux_source.os.write')
    def test_end_before_pending(self, write, close, parent):
        s = self.setup_stream()
        s.pipe.get_bus().pop_filtered.return_value = True
        self.assertFalse(s.tick())
        write.assert_called_once_with(1, b'{"type":"stream_unavailable"}\n')
        close.assert_called_once_with(1)

    @patch('linux_source.os.getppid', return_value=123)
    @patch('linux_source.os.close')
    @patch('linux_source.os.write', return_value=3)
    def test_partial_frame_gets_eof(self, write, close, parent):
        s = self.setup_stream()
        s.pipe.get_bus().pop_filtered.return_value = False
        self.assertTrue(s.tick())
        self.assertTrue(s.partial)
        s.stop()
        s.stop()
        write.assert_called_once_with(1, b'pending frame\n')
        close.assert_called_once_with(1)

    @patch('linux_source.os.getppid', return_value=123)
    @patch('linux_source.os.close')
    @patch('linux_source.os.write')
    def test_lost_login_stops_without_frame(self, write, close, parent):
        s = self.setup_stream()
        s.check_login.side_effect = PermissionError
        self.assertFalse(s.tick())
        self.assertTrue(s.stopped)
        write.assert_called_once_with(1, b'{"type":"stream_unavailable"}\n')


if __name__ == '__main__':
    unittest.main()
