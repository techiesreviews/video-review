"""The versions of one video in the local app: which file each version points to, and what moves when a new render comes
in. The rules both apps share are in tests/fixtures/review-rule-cases.json."""
from pathlib import Path
import sys
import os
import tempfile
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import mcp_server  # noqa: E402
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

    def test_a_note_from_before_the_page_noticed_a_render_is_refused(self):
        video = store.find_video(self.data, 'cut')
        context = {'durationMs': video['durationMs'], 'fps': video['fps'],
                   'keepRanges': video.get('keepRanges'), 'fileVersion': store.file_version(store.available_file(video))}
        self.render(b'second render')
        store.update_render(self.data, 'cut', 3000, [[30, 120]])
        with self.assertRaisesRegex(ValueError, 'video changed'):
            store.apply(self.data, {'action': 'add', 'videoId': 'cut', 'startMs': 1000,
                                   'text': 'Old selected words', 'reviewContext': context})
        self.assertEqual(store.comments(self.data), [])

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
        del manifest[0]['fileStamp']
        store.write(self.data / 'manifest.json', manifest)
        self.render(b'second render')
        store.update_render(self.data, 'cut', 3000, [[30, 120]])
        self.assertEqual(self.versions()[1], ('cut.v1', 1, 'cut-old.mp4'))

    def test_a_video_saved_before_file_sizes_were_kept_finds_its_old_file_under_any_name(self):
        manifest = store.videos(self.data)
        del manifest[0]['fileStamp']
        store.write(self.data / 'manifest.json', manifest)
        self.render(b'second render', 'before the review.mp4')
        store.update_render(self.data, 'cut', 3000, [[30, 120]])
        self.assertEqual(self.versions()[1], ('cut.v1', 1, 'before the review.mp4'))

    def test_a_transcript_alone_makes_the_new_version_when_the_file_changed(self):
        for ranges in ({}, {'keepRanges': [[0, 120]]}):
            with self.subTest(ranges=ranges):
                self.setUp()
                store.save_transcript(self.data, 'cut', {**WORDS, 'revision': 'first', 'draftEdits': [
                    {'id': 'E1', 'startMs': 0, 'endMs': 500, 'wordIds': ['W1'], 'quote': 'hello', 'kind': 'cut'}]})
                fixed = self.comment(1000, done=True)
                self.render(b'second render')
                store.save_transcript(self.data, 'cut', {**WORDS, 'revision': 'second', **ranges})
                store.update_render(self.data, 'cut', 4000, [[0, 120]])
                self.assertEqual(self.versions(), [('cut', 2, 'cut.mp4'), ('cut.v1', 1, 'cut-old.mp4')])
                old, new = (store.get_transcript(self.data, x) for x in ('cut.v1', 'cut'))
                self.assertEqual((old['revision'], len(old['draftEdits'])), ('first', 1))
                self.assertEqual((new['revision'], new.get('draftEdits') or []), ('second', []))
                self.assertEqual(self.places(), {fixed: ('cut.v1', 1000)})

    def test_a_transcript_for_the_same_file_does_not_read_the_whole_video_again(self):
        with mock.patch.object(store, 'fingerprint', side_effect=AssertionError('hashed')):
            store.save_transcript(self.data, 'cut', dict(WORDS))
        os.utime(self.media, ns=(1, 1))  # touched, not changed
        store.save_transcript(self.data, 'cut', dict(WORDS))
        self.assertEqual(len(self.versions()), 1)
        with mock.patch.object(store, 'fingerprint', side_effect=AssertionError('hashed')):
            store.save_transcript(self.data, 'cut', dict(WORDS))

    def test_words_of_another_cut_stay_with_the_version_they_were_made_on(self):
        store.save_transcript(self.data, 'cut', dict(WORDS))
        self.render(b'same cut, other colours')
        store.update_render(self.data, 'cut', 4000, [[0, 120]])
        self.assertTrue(store.get_transcript(self.data, 'cut')['words'], 'the same cut keeps its words')
        self.render(b'a shorter cut', 'cut-old-2.mp4')
        store.update_render(self.data, 'cut', 3000, [[30, 120]])
        self.assertFalse((self.data / 'transcripts' / 'cut.json').exists())
        self.assertTrue(store.get_transcript(self.data, 'cut.v2')['words'])

    def test_an_older_version_never_plays_another_video_that_took_its_name(self):
        self.render(b'second render')
        store.update_render(self.data, 'cut', 3000, [[30, 120]])
        old = self.folder / 'cut-old.mp4'
        self.assertEqual(store.available_file(store.find_video(self.data, 'cut.v1')), str(old))
        os.utime(old, ns=(1, 1))
        self.assertEqual(store.available_file(store.find_video(self.data, 'cut.v1')), str(old))
        for other in (b'first rendeR', b'a longer other video'):
            old.write_bytes(other)
            self.assertEqual(store.available_file(store.find_video(self.data, 'cut.v1')), '')
        old.unlink()
        self.assertEqual(store.available_file(store.find_video(self.data, 'cut.v1')), '')

    def test_a_save_that_fails_halfway_leaves_every_comment_on_a_listed_version(self):
        self.comment(3000, done=True)
        self.comment(3000)
        self.render(b'second render')
        before = self.places(), self.versions()
        real = os.replace

        def full_disk(source, target):
            if Path(target).name == 'comments.json':
                raise OSError(28, 'No space left on device')
            return real(source, target)

        with mock.patch('os.replace', side_effect=full_disk), self.assertRaises(OSError):
            store.update_render(self.data, 'cut', 3000, [[30, 120]])
        self.assertEqual((self.places(), self.versions()), before)
        self.assertEqual(list(self.data.rglob('*.tmp')), [])
        store.update_render(self.data, 'cut', 3000, [[30, 120]])
        self.assertEqual(self.versions(), [('cut', 2, 'cut.mp4'), ('cut.v1', 1, 'cut-old.mp4')])

    def test_the_words_version_follows_the_words_and_the_preview_cuts(self):
        self.assertIsNone(store.words_version(self.data, 'cut'))
        store.save_transcript(self.data, 'cut', dict(WORDS))
        first = store.words_version(self.data, 'cut')
        store.save_transcript(self.data, 'cut', {**WORDS, 'draftEdits': [
            {'id': 'E1', 'startMs': 0, 'endMs': 500, 'wordIds': ['W1'], 'quote': 'hello', 'kind': 'cut'}]}, True)
        cut = store.words_version(self.data, 'cut')
        self.assertNotEqual(cut, first)
        store.save_transcript(self.data, 'cut', {**WORDS, 'revision': 'second'})
        self.assertNotIn(store.words_version(self.data, 'cut'), (first, cut))

    def test_the_library_lists_a_video_once_and_removes_and_restores_it_whole(self):
        self.render(b'second render')
        store.update_render(self.data, 'cut', 3000, [[30, 120]])
        self.assertEqual([r['id'] for r in store.search_library(self.data)], ['cut'])
        store.archive_video(self.data, 'cut.v1')
        self.assertEqual(store.videos(self.data), [])
        store.restore_video(self.data, 'cut')
        self.assertEqual(self.versions(), [('cut', 2, 'cut.mp4'), ('cut.v1', 1, 'cut-old.mp4')])

    def test_a_name_instead_of_a_hash_makes_no_version_of_the_same_file(self):
        for seen in (True, False):
            with self.subTest(size_and_time_kept=seen):
                self.setUp()
                manifest = store.videos(self.data)
                manifest[0]['fingerprint'] = 'rough-cut-1'
                if not seen:
                    del manifest[0]['fileStamp']
                store.write(self.data / 'manifest.json', manifest)
                store.save_transcript(self.data, 'cut', dict(WORDS))
                store.save_transcript(self.data, 'cut', {**WORDS, 'keepRanges': [[10, 130]]})
                self.assertEqual(store.find_video(self.data, 'cut')['fingerprint'], 'rough-cut-1')
                store.update_render(self.data, 'cut', 4000, [[10, 130]])
                self.assertEqual(self.versions(), [('cut', 1, 'cut.mp4')])
                self.assertEqual(store.find_video(self.data, 'cut')['fingerprint'], store.fingerprint(self.media))
                self.render(b'second render')
                store.update_render(self.data, 'cut', 3000, [[30, 120]])
                self.assertEqual(self.versions(), [('cut', 2, 'cut.mp4'), ('cut.v1', 1, 'cut-old.mp4')])
                self.assertEqual(store.find_video(self.data, 'cut')['fingerprint'], store.fingerprint(self.media))
                old = store.find_video(self.data, 'cut.v1')
                self.assertEqual(store.available_file(old), old['path'])

    def name_it(self):
        """Registers the video under a name instead of a hash."""
        manifest = store.videos(self.data)
        manifest[0]['fingerprint'] = 'rough-cut-1'
        store.write(self.data / 'manifest.json', manifest)

    def test_another_file_of_the_same_size_under_a_named_version_is_a_new_version(self):
        self.name_it()
        done = self.comment(1000, done=True)
        self.render(b'other render')
        self.assertEqual(self.media.stat().st_size, (self.folder / 'cut-old.mp4').stat().st_size)
        os.utime(self.media, (1_900_000_000, 1_900_000_000))
        store.update_render(self.data, 'cut', 4000, [[0, 120]])
        self.assertEqual(self.versions(), [('cut', 2, 'cut.mp4'), ('cut.v1', 1, 'cut-old.mp4')])
        self.assertEqual(self.places()[done][0], 'cut.v1')

    def test_a_wrong_previous_file_is_refused_for_a_named_version(self):
        self.name_it()
        self.render(b'second render')
        wrong = self.folder / 'other.mp4'
        wrong.write_bytes(b'a different video')
        with self.assertRaisesRegex(ValueError, 'not the file that was reviewed'):
            store.update_render(self.data, 'cut', 3000, [[30, 120]], previous_path=str(wrong))
        self.assertEqual(self.versions(), [('cut', 1, 'cut.mp4')])
        store.update_render(self.data, 'cut', 3000, [[30, 120]], previous_path=str(self.folder / 'cut-old.mp4'))
        self.assertEqual(self.versions(), [('cut', 2, 'cut.mp4'), ('cut.v1', 1, 'cut-old.mp4')])

    def test_another_file_under_a_named_version_is_seen_by_its_transcript(self):
        self.name_it()
        store.save_transcript(self.data, 'cut', {**WORDS, 'revision': 'first'})
        self.render(b'same cut, other colours')
        store.save_transcript(self.data, 'cut', {**WORDS, 'revision': 'second'})
        self.assertEqual(self.versions(), [('cut', 2, 'cut.mp4'), ('cut.v1', 1, 'cut-old.mp4')])
        self.assertEqual(store.get_transcript(self.data, 'cut.v1')['revision'], 'first')

    def test_one_transcript_that_cannot_be_read_does_not_take_the_library_with_it(self):
        store.save_transcript(self.data, 'cut', dict(WORDS))
        path = self.data / 'transcripts' / 'cut.json'
        for broken in ('{"words": [', '[]', '"words"', '{"words": null}', '{"words": "x"}', '{"words": [1]}',
                       '{"words": [{}]}', '{"words": [{"text": "a"}]}'):
            with self.subTest(broken=broken):
                path.write_text(broken)
                store.words_version(self.data, 'cut')
                self.assertEqual([r['id'] for r in store.search_library(self.data)], ['cut'])

    def test_the_agent_gets_no_path_for_an_older_file_that_is_not_there(self):
        self.render(b'second render')
        store.update_render(self.data, 'cut', 3000, [[30, 120]])
        old = self.folder / 'cut-old.mp4'
        with mock.patch.object(mcp_server, 'DATA', self.data):
            def path():
                return mcp_server.video_info(store.find_video(self.data, 'cut.v1'))['path']
            self.assertEqual(path(), str(old))
            old.write_bytes(b'another video that took the name')
            self.assertIsNone(path())
            old.unlink()
            self.assertIsNone(path())


if __name__ == '__main__':
    unittest.main()
