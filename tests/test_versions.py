"""The versions of one video in the local app: which file each version points to, and what moves when a new render comes
in. The rules both apps share are in tests/fixtures/review-rule-cases.json."""
from pathlib import Path
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import review_store as store  # noqa: E402

WORDS = {'words': [{'id': 'W1', 'text': 'hello', 'startMs': 0, 'endMs': 500}], 'fps': 30}


class Versions(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.data = store.data_dir(Path(self.temp.name) / 'data')
        self.folder = Path(self.temp.name) / 'renders'
        self.folder.mkdir()
        self.media = self.folder / 'cut.mp4'
        self.media.write_bytes(b'first render')
        store.register_video(self.data, {'id': 'cut', 'title': 'Cut', 'label': 'Edit', 'path': str(self.media),
                                         'fps': 30, 'durationMs': 4000})

    def render(self, content, old_name='cut-old.mp4'):
        """What the agent does after the fixes: the reviewed file is renamed, the new render takes its name."""
        self.media.rename(self.folder / old_name)
        self.media.write_bytes(content)

    def versions(self):
        entries = store.videos(self.data)
        return [(v['id'], store.version_number(entries, v), Path(v['path']).name)
                for v in store.versions_of(entries, 'cut')]

    def comment(self, start, text='Fix this', done=False, video='cut'):
        comment = store.apply(self.data, {'action': 'add', 'videoId': video, 'startMs': start, 'text': text})[1]
        if done:
            store.apply(self.data, {'action': 'update', 'id': comment['id'], 'status': 'done'})
        return comment['id']

    def places(self):
        return {c['id']: (c['videoId'], c['startMs']) for c in store.comments(self.data)}

    def test_each_render_keeps_the_version_before_it_with_its_own_file(self):
        self.render(b'second render')
        store.update_render(self.data, 'cut', 3000, [[30, 120]])
        self.render(b'third render', 'cut-old-2.mp4')
        store.update_render(self.data, 'cut', 2000, [[60, 120]])
        self.assertEqual(self.versions(), [('cut', 3, 'cut.mp4'), ('cut.v2', 2, 'cut-old-2.mp4'),
                                           ('cut.v1', 1, 'cut-old.mp4')])
        self.assertEqual([v['durationMs'] for v in store.versions_of(store.videos(self.data), 'cut.v1')],
                         [2000, 3000, 4000])

    def test_open_comments_come_along_and_done_ones_stay(self):
        fixed, still_open = self.comment(3000, done=True), self.comment(3000)
        self.render(b'second render')
        store.update_render(self.data, 'cut', 3000, [[30, 120]])
        self.assertEqual(self.places(), {fixed: ('cut.v1', 3000), still_open: ('cut', 2000)})
        added_late = self.comment(3500, video='cut.v1')
        self.render(b'third render', 'cut-old-2.mp4')
        store.update_render(self.data, 'cut', 2000, [[60, 120]])
        self.assertEqual(self.places(), {fixed: ('cut.v1', 3000), still_open: ('cut', 1000),
                                         added_late: ('cut', 1500)})

    def test_a_render_of_the_same_length_is_a_new_version_when_the_file_changed(self):
        self.render(b'same length, other picture')
        store.update_render(self.data, 'cut', 4000, [[0, 120]])
        self.assertEqual(self.versions(), [('cut', 2, 'cut.mp4'), ('cut.v1', 1, 'cut-old.mp4')])
        store.update_render(self.data, 'cut', 4000, [[0, 120]])
        self.assertEqual(len(self.versions()), 2, 'a second call for the same file made another version')

    def test_a_better_mapping_for_the_same_file_is_no_new_version(self):
        fixed, still_open = self.comment(3000, done=True), self.comment(3000)
        store.update_render(self.data, 'cut', 4000, [[30, 150]])
        self.assertEqual(self.versions(), [('cut', 1, 'cut.mp4')])
        self.assertEqual(self.places(), {fixed: ('cut', 2000), still_open: ('cut', 2000)})

    def test_open_video_and_set_transcript_make_one_version_in_either_order(self):
        for first_transcript in (False, True):
            with self.subTest(first_transcript=first_transcript):
                self.setUp()
                store.save_transcript(self.data, 'cut', {**WORDS, 'revision': 'first', 'keepRanges': [[0, 120]]})
                self.render(b'second render')
                steps = [lambda: store.update_render(self.data, 'cut', 4000, [[30, 150]]),
                         lambda: store.save_transcript(self.data, 'cut', {**WORDS, 'revision': 'second',
                                                                          'keepRanges': [[30, 150]]})]
                for step in reversed(steps) if first_transcript else steps:
                    step()
                self.assertEqual(self.versions(), [('cut', 2, 'cut.mp4'), ('cut.v1', 1, 'cut-old.mp4')])
                self.assertEqual([store.get_transcript(self.data, x)['revision'] for x in ('cut', 'cut.v1')],
                                 ['second', 'first'])
                self.assertEqual(store.find_video(self.data, 'cut.v1')['keepRanges'], [[0, 120]])

    def test_an_old_file_that_is_gone_is_never_replaced_by_the_new_one(self):
        self.media.write_bytes(b'rendered over the reviewed file')
        store.update_render(self.data, 'cut', 3000, [[30, 120]])
        old = store.find_video(self.data, 'cut.v1')
        self.assertEqual(old['path'], '')
        self.assertIsNone(store.file_version(old['path']))

    def test_the_agent_can_say_where_the_old_file_went(self):
        elsewhere = Path(self.temp.name) / 'archive.mp4'
        self.media.rename(elsewhere)
        self.media.write_bytes(b'second render')
        with self.assertRaises(ValueError):
            store.update_render(self.data, 'cut', 3000, [[30, 120]], previous_path=str(self.media))
        self.assertEqual(len(self.versions()), 1)
        store.update_render(self.data, 'cut', 3000, [[30, 120]], previous_path=str(elsewhere))
        self.assertEqual(self.versions()[1], ('cut.v1', 1, 'archive.mp4'))

    def test_a_video_saved_before_file_sizes_were_kept_finds_its_old_file_by_name(self):
        manifest = store.videos(self.data)
        del manifest[0]['fileSize']
        store.write(self.data / 'manifest.json', manifest)
        self.render(b'second render')
        store.update_render(self.data, 'cut', 3000, [[30, 120]])
        self.assertEqual(self.versions()[1], ('cut.v1', 1, 'cut-old.mp4'))

    def test_the_library_lists_a_video_once_and_removes_and_restores_it_whole(self):
        self.render(b'second render')
        store.update_render(self.data, 'cut', 3000, [[30, 120]])
        self.assertEqual([r['id'] for r in store.search_library(self.data)], ['cut'])
        store.archive_video(self.data, 'cut.v1')
        self.assertEqual(store.videos(self.data), [])
        store.restore_video(self.data, 'cut')
        self.assertEqual(self.versions(), [('cut', 2, 'cut.mp4'), ('cut.v1', 1, 'cut-old.mp4')])


if __name__ == '__main__':
    unittest.main()
