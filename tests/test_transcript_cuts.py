"""Preview cuts are never lost or silently replaced in the local app: a save is applied to the newest cuts, and words
sent again leave them. The cases are shared with tests/transcript-cuts.test.mjs."""
import json
from pathlib import Path
import sys
import tempfile
import unittest

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
import review_store as store

CASES=json.loads((ROOT/'tests/fixtures/cut-merge-cases.json').read_text(encoding='utf-8'))
WORDS=[{'id':f'W{i}','text':f'word{i}','startMs':i*1000+50,'endMs':i*1000+850} for i in range(4)]

def cut(row):
    id_,start,end,word_ids,*taken=row
    return {'id':id_,'startMs':start,'endMs':end,'wordIds':word_ids,'quote':id_,'kind':'words','commentId':None,**({'takenIn':[cut(r) for r in taken[0]]} if taken else {})}
def ids(transcript):return [e['id'] for e in transcript['draftEdits']]

class TranscriptCutTests(unittest.TestCase):
    def review(self,now):
        """A data folder whose video holds these cuts."""
        temp=tempfile.TemporaryDirectory();self.addCleanup(temp.cleanup);data=store.data_dir(temp.name)
        self.media=Path(temp.name)/'v.mp4';self.media.write_bytes(b'first render')
        store.register_video(data,{'id':'v','title':'V','label':'V','path':str(self.media),'fps':25,'durationMs':4000,'keepRanges':[[0,100]]})
        store.save_transcript(data,'v',{'words':WORDS,'revision':'r1','draftEdits':[cut(r) for r in now]});return data

    def test_two_places_save_cuts(self):
        for case in CASES['merge']:
            with self.subTest(case['name']):
                data=self.review(case['now']);before=store.get_transcript(data,'v')
                body={'words':WORDS,'draftEdits':[cut(r) for r in case['mine']]}
                if case['was'] is not None:body['draftEditsWas']=[cut(r) for r in case['was']]
                if case['saved'] is None:
                    with self.assertRaises(ValueError) as refused:store.save_transcript(data,'v',body,edits_only=True)
                    self.assertEqual(str(refused.exception),store.MESSAGES['cutsChanged'])
                    self.assertEqual(store.get_transcript(data,'v'),before,'the saved cuts stay')
                else:
                    self.assertEqual(ids(store.save_transcript(data,'v',body,edits_only=True)),case['saved'])
                    self.assertEqual(ids(store.get_transcript(data,'v')),case['saved'])

    def test_an_agent_sends_words_again(self):
        for case in CASES['resend']:
            with self.subTest(case['name']):
                now=case.get('now',[['a',0,900,['W0']]]);data=self.review(now);send=dict(case['send']);prefix=send.pop('ids','W');text=send.pop('text',None)
                body={'words':[{**w,'id':f'{prefix}{i}','text':text or w['text']} for i,w in enumerate(WORDS)],'revision':'r2',**send}
                for key in ('draftEdits','draftEditsWas'):
                    if key in body:body[key]=[cut(r) for r in body[key]]
                if 'refused' in case:
                    with self.assertRaises(ValueError) as refused:store.save_transcript(data,'v',body)
                    self.assertEqual(str(refused.exception),store.MESSAGES[case['refused']]);self.assertEqual(ids(store.get_transcript(data,'v')),[r[0] for r in now]);continue
                self.assertEqual(ids(store.save_transcript(data,'v',body)),case['saved'])
                stored=store.get_transcript(data,'v');self.assertEqual((ids(stored),stored['revision']),(case['saved'],'r2'))
                if 'words' in case:self.assertEqual(stored['draftEdits'][0]['wordIds'],case['words'])

    def test_words_for_a_new_render_start_without_the_cuts_of_the_one_before(self):
        data=self.review([['a',0,900,['W0']]]);self.media.rename(self.media.with_name('v-old.mp4'));self.media.write_bytes(b'second render, longer')
        self.assertEqual(ids(store.save_transcript(data,'v',{'words':WORDS,'revision':'r2'})),[])
        self.assertEqual(ids(store.get_transcript(data,'v.v1')),['a'])

    def new_render(self,data):
        self.media.rename(self.media.with_name('v-old.mp4'));self.media.write_bytes(b'second render, longer')
        store.update_render(data,'v',4000,[[0,100]])
    def send(self,data,text=None,**rest):return store.save_transcript(data,'v',{'words':[{**w,'text':text or w['text']} for w in WORDS],**rest})

    def test_the_first_words_of_a_render_leave_the_old_cuts_with_the_version_before_it_and_keep_newer_ones(self):
        data=self.review([['a',0,900,['W0']]]);self.new_render(data)
        now=store.get_transcript(data,'v');self.assertEqual(ids(now),['a'],'the same cut keeps its words and cuts')
        store.save_transcript(data,'v',{**now,'onVersion':2,'draftEdits':[*now['draftEdits'],cut(['c',3000,3900,['W3']])],'draftEditsWas':now['draftEdits']},edits_only=True)
        self.assertEqual((ids(self.send(data,'Its own')),ids(store.get_transcript(data,'v.v1'))),(['c'],['a']))
        self.assertEqual(ids(self.send(data,'Corrected')),['c'])

    def test_a_save_of_cuts_started_on_the_version_before_does_not_land_on_a_render_with_the_same_words(self):
        data=self.review([['a',0,900,['W0']]]);old=store.get_transcript(data,'v');self.assertEqual(store.page_transcript(data,'v'),{**old,'onVersion':1})
        self.new_render(data);before=store.get_transcript(data,'v');undo={**old,'draftEdits':[],'draftEditsWas':old['draftEdits'],'onVersion':1}
        with self.assertRaises(ValueError) as refused:store.save_transcript(data,'v',undo,edits_only=True)
        self.assertEqual(str(refused.exception),store.MESSAGES['transcriptChanged']);self.assertEqual(store.get_transcript(data,'v'),before)
        self.assertEqual(ids(store.save_transcript(data,'v.v1',undo,edits_only=True)),[])
        unsaid={key:value for key,value in undo.items() if key!='onVersion'}
        with self.assertRaises(ValueError) as refused:store.save_transcript(data,'v',unsaid,edits_only=True)
        self.assertEqual(str(refused.exception),store.MESSAGES['oldPage'],'a page from before versions were sent')
        self.assertEqual(ids(store.save_transcript(data,'v.v1',{**unsaid,'draftEditsWas':[]},edits_only=True)),[],'on a first version it can still save')
        saved=store.save_transcript(data,'v',{**undo,'onVersion':2},edits_only=True);self.assertEqual(ids(saved),[]);self.assertNotIn('onVersion',saved)

    def test_the_first_words_of_a_render_that_still_shows_the_earlier_cuts(self):
        for case in CASES['carried']:
            with self.subTest(case['name']):
                data=self.review([['a',0,900,['W0']]]);self.new_render(data)
                saved=self.send(data,'Its own',**{key:[cut(r) for r in rows] for key,rows in case['send'].items()})
                self.assertEqual((ids(saved),ids(store.get_transcript(data,'v.v1'))),(case['saved'],['a']))

    def test_a_corrected_word_later_keeps_the_cuts_that_came_along_with_the_same_words(self):
        data=self.review([['a',0,900,['W0']]]);self.new_render(data)
        self.send(data);self.assertEqual(ids(self.send(data,'Corrected')),['a'])

    def test_a_cut_saved_elsewhere_changes_the_words_version(self):
        data=self.review([]);before=store.words_version(data,'v')
        store.save_transcript(data,'v',{'words':WORDS,'draftEdits':[cut(['b',2000,2900,['W2']])],'draftEditsWas':[]},edits_only=True)
        self.assertNotEqual(store.words_version(data,'v'),before,'an open page hears of the cut')

if __name__=='__main__':unittest.main()
