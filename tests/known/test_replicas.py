import datetime
import json
import os
import shutil
import tempfile
import unittest
from unittest import mock

from dirdelta.known import replicalog
from dirdelta.known import replicas


class ReplicasTest(unittest.TestCase):
    def test_a_pair_used_again_moves_to_the_top_once(self):
        known = replicas.Replicas()
        for pair in [('/a', '/b'), ('/c', '/d'), ('/a', '/b')]:
            known.record(*pair)
        self.assertEqual(known.history, [('/a', '/b'), ('/c', '/d')])

    def test_a_pair_is_the_same_either_way_around(self):
        known = replicas.Replicas()
        known.record('/a', '/b')
        known.record('/b', '/a')
        # Kept the way around it was last used
        self.assertEqual(known.history, [('/b', '/a')])

    def test_paths_are_normalized(self):
        known = replicas.Replicas()
        known.record('/a/', 'cloud//b/')
        known.record('/a', 'cloud/b')
        self.assertEqual(known.history, [('/a', 'cloud/b')])
        with mock.patch('os.getcwd', return_value='/home/me'):
            self.assertEqual(replicas.normalized('dir/sub'), '/home/me/dir/sub')

    def test_history_is_capped(self):
        known = replicas.Replicas()
        for i in range(replicas.MAX_HISTORY + 5):
            known.record('/a%d' % (i,), '/b')
        self.assertEqual(len(known.history), replicas.MAX_HISTORY)
        self.assertEqual(known.history[0], ('/a%d' % (replicas.MAX_HISTORY + 4,), '/b'))

    def test_toggle_favorite(self):
        known = replicas.Replicas()
        self.assertFalse(known.is_favorite('/a', '/b'))
        known.toggle_favorite('/a', '/b')
        self.assertTrue(known.is_favorite('/b', '/a'))
        self.assertEqual(known.favorites, [('/a', '/b')])
        known.toggle_favorite('/b/', '/a')
        self.assertFalse(known.is_favorite('/a', '/b'))
        self.assertEqual(known.favorites, [])

    def test_recent_leaves_out_the_favorites(self):
        known = replicas.Replicas()
        known.record('/a', '/b')
        known.record('/c', '/d')
        known.toggle_favorite('/b', '/a')
        self.assertEqual(known.recent(), [('/c', '/d')])


class ReplicasFileLabelsTest(unittest.TestCase):
    def test_a_name_given_while_a_sync_goes_on_stays_when_the_sync_saves(self):
        # The sync loaded the file before; the web page names a replica; the sync saves what it compared
        with tempfile.TemporaryDirectory() as tmpdir, mock.patch('dirdelta.known.replicas.REPLICAS_FILE',
                                                                 os.path.join(tmpdir, 'replicas.json')):
            replicas.save(replicas.Replicas(history=[('/a', '/b')]))
            sync = replicas.load()
            page = replicas.load()
            page.set_label('uuid:1', 'laptop')
            replicas.save(page)
            sync.note_compared('/a', '/b', 1, 2, datetime.datetime(2026, 11, 21, 9, 0))
            replicas.save(sync)
            found = replicas.load()
            self.assertEqual(found.labels, {'uuid:1': 'laptop'})
            self.assertEqual(found.comparison('/a', '/b')['only'], [1, 2])
            # (And the sync has it too, so its next save keeps it)
            self.assertEqual(sync.labels, {'uuid:1': 'laptop'})

    def test_labels_are_kept(self):
        with tempfile.TemporaryDirectory() as tmpdir, mock.patch('dirdelta.known.replicas.REPLICAS_FILE',
                                                                 os.path.join(tmpdir, 'replicas.json')):
            known = replicas.Replicas()
            known.set_label('uuid:1', 'laptop')
            replicas.save(known)
            self.assertEqual(replicas.load().labels, {'uuid:1': 'laptop'})
            known.set_label('uuid:1', None)
            replicas.save(known)
            self.assertEqual(replicas.load().labels, {})


class ReplicasFileTest(unittest.TestCase):
    def setUp(self):
        self.tmpdir = tempfile.mkdtemp()
        # Registered first, so it runs after the other cleanups
        self.addCleanup(shutil.rmtree, self.tmpdir)
        self.path = os.path.join(self.tmpdir, 'config', 'dirdelta', 'replicas.json')
        patcher = mock.patch('dirdelta.known.replicas.REPLICAS_FILE', self.path)
        patcher.start()
        self.addCleanup(patcher.stop)

    def write(self, content):
        os.makedirs(os.path.dirname(self.path), exist_ok=True)
        with open(self.path, 'w') as f:
            f.write(content)

    def test_no_file_is_no_replicas(self):
        known = replicas.load()
        self.assertEqual((known.history, known.favorites), ([], []))

    def test_saved_replicas_load_back(self):
        known = replicas.Replicas()
        known.record('/a', 'cloud/b')
        known.toggle_favorite('/mnt/win', 'cloud/me')
        known.record_sort('cloud/unsorted', 'cloud/me')
        known.record_dir('cloud/me/', 'photos/2026')
        known.record_followers('cloud/me', ['/mnt/win'])
        known.add_replica('/disk/me/')
        known.add_inbox('cloud/phone')
        known.set_look('disk-key', 'teal', 'usb')
        known.set_look('other-key', 'no such color', 'no such icon')
        known.add_phone('Google_Pixel_8_3A170DLJH002DN', 'my pixel')
        # Its dir is made
        replicas.save(known)
        loaded = replicas.load()
        self.assertEqual(loaded.history, [('/a', 'cloud/b')])
        self.assertEqual(loaded.favorites, [('/mnt/win', 'cloud/me')])
        self.assertEqual(loaded.sorts, [('cloud/unsorted', 'cloud/me')])
        self.assertEqual(loaded.dirs_of('cloud/me'), ['photos/2026'])
        self.assertEqual(loaded.followers, {'cloud/me': ['/mnt/win']})
        self.assertEqual((['/disk/me'], ['cloud/phone']), (loaded.added_replicas, loaded.added_inboxes))
        # (A look of neither a known color nor icon isn't kept)
        self.assertEqual(loaded.looks, {'disk-key': {'color': 'teal', 'icon': 'usb'}})
        self.assertEqual({'Google_Pixel_8_3A170DLJH002DN': {'name': 'my pixel'}}, loaded.phones)
        with open(self.path) as f:
            self.assertEqual(json.load(f), {'favorites': [['/mnt/win', 'cloud/me']],
                                            'history': [['/a', 'cloud/b']],
                                            'sorts': [['cloud/unsorted', 'cloud/me']],
                                            'recent_dirs': {'cloud/me': ['photos/2026']},
                                            'known': {}, 'compared': [], 'labels': {},
                                            'followers': {'cloud/me': ['/mnt/win']},
                                            'replicas': ['/disk/me'], 'inboxes': ['cloud/phone'],
                                            'looks': {'disk-key': {'color': 'teal', 'icon': 'usb'}},
                                            'main': None, 'pairs': [], 'records': {},
                                            'phones': {'Google_Pixel_8_3A170DLJH002DN': {'name': 'my pixel'}},
                                            'inbox_counts': {}})

    def test_with_a_main_replica_each_other_is_paired_with_it_and_the_pairs_added_too(self):
        known = replicas.Replicas()
        for path in ('/laptop', 'cloud/me', '/usb'):
            known.add_replica(path)
        self.assertEqual(len(known.pairs()), 3)
        known.set_main('/laptop/')
        known.add_pair('cloud/me', '/usb')
        known.add_pair('/usb', 'cloud/me')
        self.assertEqual(known.pairs(), [('/laptop', 'cloud/me'), ('/laptop', '/usb'), ('cloud/me', '/usb')])
        self.assertTrue(known.is_extra_pair('/usb', 'cloud/me'))
        replicas.save(known)
        loaded = replicas.load()
        self.assertEqual((loaded.main_replica, loaded.extra_pairs), ('/laptop', [('cloud/me', '/usb')]))
        loaded.remove_pair('/usb', 'cloud/me')
        loaded.set_main(None)
        self.assertEqual(len(loaded.pairs()), 3)

    def test_a_pairs_comparison_loads_back_either_way_around(self):
        known = replicas.Replicas()
        known.note_compared('/a', 'cloud/b', 3, 0, datetime.datetime(2026, 11, 1, 14, 5))
        known.note_compared('/a/', 'cloud/b', 2, 1, datetime.datetime(2026, 11, 1, 15, 0))
        replicas.save(known)
        loaded = replicas.load()
        not_noted = {'differ': None, 'uncompared': None, 'deep': False}
        self.assertEqual(loaded.comparison('/a', 'cloud/b'), dict(not_noted, only=[2, 1], when='2026-11-01 15:00', total=None))
        self.assertEqual(loaded.comparison('cloud/b', '/a'), dict(not_noted, only=[1, 2], when='2026-11-01 15:00', total=None))
        loaded.note_compared('/a', 'cloud/b', 2, 1, datetime.datetime(2026, 11, 2, 9, 0), totals=[100, 99], differ=4, uncompared=7,
                             deep=True)
        replicas.save(loaded)
        found = replicas.load().comparison('cloud/b', '/a')
        self.assertEqual(([99, 100], 4, 7, True), (found['total'], found['differ'], found['uncompared'], found['deep']))
        self.assertIsNone(loaded.comparison('/a', '/c'))

    def test_whats_known_of_a_replica_by_its_identity(self):
        known = replicas.Replicas()
        entry = replicalog.Entry(datetime.date(2026, 5, 17), 'removed old money.ods')
        known.note_seen('uuid:U:/eliran', '/mnt/win/eliran/', entry, datetime.datetime(2026, 10, 30, 9, 5))
        # The same disk, mounted elsewhere; a log that couldn't be read keeps the entry kept
        known.note_seen('uuid:U:/eliran', '/media/disk/eliran', None, datetime.datetime(2026, 10, 30, 10, 0))
        info = known.known['uuid:U:/eliran']
        self.assertEqual(info['paths'], ['/media/disk/eliran', '/mnt/win/eliran'])
        self.assertEqual(info['last_entry'], {'date': '2026-05-17', 'text': 'removed old money.ods'})
        self.assertEqual(info['seen'], '2026-10-30 10:00')
        self.assertIsNone(info['changed'])
        self.assertIs(known.info_at('/mnt/win/eliran'), info)
        self.assertIsNone(known.info_at('/elsewhere'))
        known.note_changed('uuid:U:/eliran', datetime.datetime(2026, 10, 30, 11, 0))
        known.note_entry('uuid:U:/eliran', replicalog.Entry(datetime.date(2026, 10, 30), 'copied 2 files'))
        self.assertEqual((info['changed'], info['last_entry']['date']), ('2026-10-30 11:00', '2026-10-30'))

    def test_a_sorted_trees_recent_dirs_the_latest_first_once_and_capped(self):
        known = replicas.Replicas()
        for relpath in ['a', 'b', 'a', '']:
            known.record_dir('/sorted', relpath)
        known.record_dir('/other', 'c')
        self.assertEqual(known.dirs_of('/sorted/'), ['', 'a', 'b'])
        self.assertEqual(known.dirs_of('/none'), [])
        for number in range(replicas.MAX_RECENT_DIRS + 1):
            known.record_dir('/sorted', str(number))
        self.assertEqual(len(known.dirs_of('/sorted')), replicas.MAX_RECENT_DIRS)

    def test_a_sorted_trees_other_replicas_the_picked_first_then_its_pairs(self):
        known = replicas.Replicas()
        known.record('cloud/me', '/mnt/win/me')
        known.toggle_favorite('/backup/me', 'cloud/me')
        known.record('/a', '/b')
        self.assertEqual(known.followers_of('cloud/me/'), ['/backup/me', '/mnt/win/me'])
        known.record_followers('cloud/me', ['/mnt/win/me', '/usb/me/'])
        self.assertEqual(known.followers_of('cloud/me'), ['/mnt/win/me', '/usb/me', '/backup/me'])
        self.assertEqual(known.followers_of('/a'), ['/b'])

    def test_sorts_are_kept_the_latest_first_and_by_their_way_around(self):
        known = replicas.Replicas()
        known.record_sort('/in', '/sorted')
        known.record_sort('/other', '/sorted')
        known.record_sort('/in', '/sorted')
        known.record_sort('/sorted', '/in')
        self.assertEqual(known.sorts, [('/sorted', '/in'), ('/in', '/sorted'), ('/other', '/sorted')])
        for i in range(replicas.MAX_SORTS + 2):
            known.record_sort('/in%d' % (i,), '/sorted')
        self.assertEqual(len(known.sorts), replicas.MAX_SORTS)

    def test_a_file_from_before_sorts_has_none(self):
        os.makedirs(os.path.dirname(self.path), exist_ok=True)
        with open(self.path, 'w') as f:
            json.dump({'history': [], 'favorites': []}, f)
        self.assertEqual(replicas.load().sorts, [])
        self.assertEqual(os.listdir(os.path.dirname(self.path)), ['replicas.json'])

    def test_hand_edited_paths_are_normalized(self):
        self.write('{"favorites": [["/mnt/win/", "cloud//me"]]}')
        self.assertEqual(replicas.load().favorites, [('/mnt/win', 'cloud/me')])

    def test_a_broken_file_is_an_error_and_is_kept(self):
        for content in ['{"favorites": [["/a"]]}', 'not json', '[]', '{"history": [[1, 2]]}']:
            self.write(content)
            with self.assertRaises(replicas.ReplicasError) as raised:
                replicas.load()
            self.assertIn(self.path, str(raised.exception))
            with open(self.path) as f:
                self.assertEqual(f.read(), content)

    def test_an_unwritable_file_is_an_error(self):
        self.write('{}')
        os.chmod(os.path.dirname(self.path), 0o500)
        self.addCleanup(os.chmod, os.path.dirname(self.path), 0o700)
        if os.access(os.path.dirname(self.path), os.W_OK):
            self.skipTest("root can write anywhere")
        with self.assertRaises(replicas.ReplicasError):
            replicas.save(replicas.Replicas())


if __name__ == '__main__':
    unittest.main()
