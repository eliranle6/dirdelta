"""Comparing a pair again in the background (web/comparing/): both file lists read anew, what each lacks and the files
both have that differ noted as the pair's comparison, quick or deep, one at a time, each pair once; nothing changed in
the replicas"""
import os
import shutil
import tempfile
import threading
import time
import unittest
from unittest import mock

import helpers
from dirdelta.hashes import hashing
from dirdelta.known import replicas
from dirdelta.known import users
from dirdelta.web import comparing


class ComparingTest(unittest.TestCase):
    def setUp(self):
        self.tmpdir = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.tmpdir)
        self.a, self.b = os.path.join(self.tmpdir, 'a'), os.path.join(self.tmpdir, 'b')
        helpers.make_files(self.a, ['both.txt', 'only-a/1.txt', 'only-a/2.txt'])
        helpers.make_files(self.b, ['both.txt', 'only-b.txt'])
        patcher = mock.patch('dirdelta.known.replicas.REPLICAS_FILE', os.path.join(self.tmpdir, 'replicas.json'))
        patcher.start()
        self.addCleanup(patcher.stop)

    def wait(self):
        for _ in range(500):
            if not any(one['doing'] for one in comparing.state()):
                return
            time.sleep(0.01)
        self.fail("still comparing")

    def test_a_pair_compared_again_has_its_counts_noted(self):
        with open(os.path.join(self.b, 'both.txt'), 'w') as changed:
            changed.write('longer than it was')
        comparing.start(users.OWNER, [(self.a, self.b)])
        self.wait()
        found = replicas.load().comparison(self.a, self.b)
        self.assertEqual(([2, 1], [3, 2], 1, False), (found['only'], found['total'], found['differ'], found['deep']))
        self.assertEqual(['both.txt', 'only-b.txt'], sorted(os.listdir(self.b)))

    def test_one_whose_disk_isnt_there_says_so(self):
        comparing.start(users.OWNER, [(self.a, os.path.join(self.tmpdir, 'gone'))])
        self.wait()
        self.assertEqual(["its disk isn't mounted"], [one['error'] for one in comparing.state()])

    def test_a_pair_being_compared_isnt_compared_again_either_way_round(self):
        listing = threading.Event()
        factory = comparing.pair.localdiskdirtree.factory
        with mock.patch('dirdelta.web.comparing.pair.localdiskdirtree.factory',
                        side_effect=lambda *args, **kwargs: listing.wait(5) and factory(*args, **kwargs)):
            self.assertEqual(1, comparing.start(users.OWNER, [(self.a, self.b)]))
            self.assertEqual(0, comparing.start(users.OWNER, [(self.b, self.a)], deep=True))
            self.assertEqual([(self.a, self.b, False)], [(one['a'], one['b'], one['deep']) for one in comparing.state()])
            listing.set()
            self.wait()

    def test_a_deep_one_hashes_the_local_replicas_files_first(self):
        hashed = []
        job = mock.Mock(with_media=True, is_started=lambda: True)
        job.progress.return_value = mock.Mock(state=hashing.DONE)
        with mock.patch('dirdelta.screens.hashes_screen.dashboard_actions.start_hashing', side_effect=lambda path, media: hashed.append(path)), \
                mock.patch('dirdelta.hashes.hashing.job_for', side_effect=lambda path: job if path in hashed else None):
            comparing.start(users.OWNER, [(self.a, self.b)], deep=True)
            self.wait()
        self.assertEqual([self.a, self.b], hashed)
        self.assertTrue(replicas.load().comparison(self.a, self.b)['deep'])


if __name__ == '__main__':
    unittest.main()
