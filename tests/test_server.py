import http.client
import json
from pathlib import Path
import re
import sys
import tempfile
import threading
import unittest
from unittest import mock
from urllib.request import Request, urlopen
from urllib.error import HTTPError

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import server
import loudness
import media_tools

class ReviewServerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp=tempfile.TemporaryDirectory()
        cls.data=Path(cls.temp.name)
        cls.media=cls.data/'example.mp4'
        cls.media.write_bytes(bytes(range(256)))
        cls.httpd=server.create_server(0,cls.data)
        cls.origin=f'http://127.0.0.1:{cls.httpd.server_port}'
        (cls.data/'manifest.json').write_text(json.dumps([{'id':'example-v1','title':'Example','label':'v1','path':str(cls.media),'fps':30,'durationMs':60000,'fingerprint':'example','keepRanges':[[0,1800]]}]))
        cls.thread=threading.Thread(target=cls.httpd.serve_forever,daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown();cls.httpd.server_close();cls.thread.join();cls.temp.cleanup()

    def request(self,path,body=None,headers=None):
        req=Request(self.origin+path,data=json.dumps(body).encode() if body is not None else None,headers=headers or {})
        return urlopen(req,timeout=3)

    def test_byte_range_preserves_exact_data(self):
        with self.request('/media/example-v1',headers={'Range':'bytes=12-31'}) as r:
            assert r.status==206
            assert r.headers['Content-Range']=='bytes 12-31/256'
            assert r.read()==bytes(range(12,32))

    def test_library_requests_read_the_manifest_once(self):
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(server,'DATA',Path(tmp)):
            data=Path(tmp)
            (data/'transcripts').mkdir()
            ids=['good','missing','broken','../outside','older']
            videos=[dict(id=key,title='Example',label='v1',path='') for key in ids]
            videos[-1].update(versionOf='good',version=1)
            (data/'manifest.json').write_text(json.dumps(videos))
            words=json.dumps({'words':[{'text':'Found','startMs':123}]})
            for key in ('good','older','../outside','unlisted'):
                (data/'transcripts'/(key+'.json')).write_text(words)
            (data/'transcripts'/'broken.json').write_text('{')
            for route in ('/api/library/search?q=found','/api/videos'):
                with self.subTest(route=route), mock.patch.object(server.store,'read',wraps=server.store.read) as read:
                    with self.request(route) as response:
                        rows=json.load(response)
                    if route=='/api/videos':
                        self.assertEqual([row['id'] for row in rows],ids)
                        good,missing,broken,invalid,older=[row['wordsVersion'] for row in rows]
                        self.assertIsNone(missing)
                        self.assertEqual(good,older)
                        self.assertNotEqual(good,broken)
                        self.assertEqual(invalid,broken)
                    else:
                        self.assertEqual([(row['id'],row['atMs']) for row in rows],[('good',123)])
                    self.assertEqual(sum(call.args[0]==data/'manifest.json' for call in read.call_args_list),1)
            for key in ('broken','../outside','unlisted'):
                with self.assertRaises(ValueError):
                    server.store.get_transcript(data,key)
                self.assertEqual(server.store.library_transcript(data,key),{})

    def test_manifest_does_not_expose_local_path(self):
        with self.request('/api/videos') as r:
            item=json.load(r)[0]
            assert 'path' not in item

    def test_transcript_endpoint_preserves_word_times_and_rejects_wrong_cut(self):
        headers={'Content-Type':'application/json','Origin':self.origin}
        document={'words':[{'id':'W1','text':'Finish','startMs':100,'endMs':500}],
                  'revision':'test','cuts':[{'id':'J1','atMs':700,'risk':True}]}
        with self.request('/api/transcript/example-v1',document,headers) as response:
            assert json.load(response)['words'][0]['startMs']==100
        with self.request('/api/transcript/example-v1') as response:
            saved=json.load(response);assert saved['words'][0]['id']=='W1'
        try:self.request('/api/transcript/example-v1',{'words':[{'id':'W1','text':'Wrong cut','startMs':0,'endMs':900000}]},headers)
        except HTTPError as error:assert error.code==400
        else:raise AssertionError('A transcript from a longer cut was accepted')
        with self.request('/api/transcript/example-v1') as response:assert json.load(response)==saved

    def test_the_page_s_edits_only_save_is_refused_once_the_words_changed(self):
        headers={'Content-Type':'application/json','Origin':self.origin}
        words=[{'id':'W1','text':'Finish','startMs':100,'endMs':500}]
        with self.request('/api/transcript/example-v1',{'words':words,'revision':'r1'},headers):pass
        with self.request('/api/transcript/example-v1') as response:version=json.load(response)['onVersion'] # The page sends it back with its cuts.
        cut={'id':'c','startMs':100,'endMs':500,'wordIds':['W1'],'quote':'Finish'}
        with self.request('/api/transcript/example-v1',{'words':words,'revision':'r1','onVersion':version,'draftEdits':[cut],'editsOnly':True},headers) as response:
            assert json.load(response)['draftEdits'][0]['id']=='c'
        newer=[{'id':'W1','text':'Finish','startMs':120,'endMs':500}]
        with self.request('/api/transcript/example-v1',{'words':newer,'revision':'r1'},headers):pass
        try:self.request('/api/transcript/example-v1',{'words':words,'revision':'r1','onVersion':version,'draftEdits':[cut],'editsOnly':True},headers)
        except HTTPError as error:assert error.code==400 and 'transcript changed' in json.load(error)['error']
        else:raise AssertionError('An edits-only save wrote old words over new ones')
        with self.request('/api/transcript/example-v1') as response:assert json.load(response)['words'][0]['startMs']==120

    def test_a_body_that_is_not_an_object_gets_a_plain_400(self):
        headers={'Content-Type':'application/json','Origin':self.origin}
        for path in ('/api/transcript/example-v1','/api/comments','/api/library','/api/view'):
            for body in (None,[]):
                req=Request(self.origin+path,data=json.dumps(body).encode(),headers=headers)
                try:urlopen(req,timeout=3)
                except HTTPError as error:assert error.code==400 and 'JSON object' in json.load(error)['error'],(path,body)
                else:raise AssertionError(f'{path} took {body!r}')

    def test_a_full_transcript_read_back_by_the_page_takes_an_edits_only_save(self):
        # Original words with an empty label, joins and a source mapping, as the page reads them and sends them back.
        headers={'Content-Type':'application/json','Origin':self.origin}
        words=[{'id':'W1','text':'Finish','startMs':100,'endMs':500}]
        full={'words':words,'revision':None,'cuts':[{'id':'J1','atMs':700}],'keepRanges':[[0,1800]],'fps':30,
              'original':{'durationMs':65000,'label':'','words':words}}
        with self.request('/api/transcript/example-v1',full,headers):pass
        with self.request('/api/transcript/example-v1') as response:page=json.load(response)
        page['label']='Word-timed transcript';page['revision']='imported';page['original']['label']='Original recording'
        cut={'id':'c','startMs':100,'endMs':500,'wordIds':['W1'],'quote':'Finish'}
        with self.request('/api/transcript/example-v1',{**page,'draftEdits':[cut],'editsOnly':True},headers) as response:
            assert json.load(response)['draftEdits'][0]['id']=='c'

    def test_agent_status_is_true_only_while_the_agent_is_alive(self):
        seen=self.data/'agent-seen.json'
        seen.unlink(missing_ok=True)
        with self.request('/api/agent') as r:assert json.load(r)=={'connected':False}
        server.store.touch_agent(self.data)
        with self.request('/api/agent') as r:assert json.load(r)=={'connected':True}
        seen.write_text(json.dumps({'pid':1,'at':'2020-01-01T00:00:00+00:00'}))
        with self.request('/api/agent') as r:assert json.load(r)=={'connected':False}
        seen.write_text('{"at":"not a time"}')
        with self.request('/api/agent') as r:assert json.load(r)=={'connected':False}
        seen.unlink(missing_ok=True)

    def test_file_version_changes_when_the_file_is_replaced(self):
        with self.request('/api/videos') as r:before=json.load(r)[0]['fileVersion']
        self.media.write_bytes(bytes(range(128)))
        try:
            with self.request('/api/videos') as r:assert json.load(r)[0]['fileVersion'] not in (None,before)
        finally:self.media.write_bytes(bytes(range(256)))

    def test_comment_range_is_persisted_in_milliseconds(self):
        note={'action':'add','videoId':'example-v1','startMs':20123,'endMs':20567,'text':'Remove repeat','category':'speech','createdAt':'2026-01-01T00:00:00Z'}
        with self.request('/api/comments',note,{'Content-Type':'application/json','Origin':self.origin}) as r:
            comments=json.load(r)['comments']
        saved=comments[-1]
        assert (saved['startMs'],saved['endMs'])==(20123,20567)
        persisted=json.loads((self.data/'comments.json').read_text())['comments']
        assert saved in persisted

    def test_comment_can_be_deleted(self):
        headers={'Content-Type':'application/json','Origin':self.origin}
        note={'action':'add','videoId':'example-v1','startMs':1000,'endMs':None,'text':'Delete me','createdAt':'2026-01-01T00:00:00Z'}
        with self.request('/api/comments',note,headers) as r:
            saved=json.load(r)['comments'][-1]
        with self.request('/api/comments',{'action':'delete','id':saved['id']},headers) as r:
            assert all(c['id']!=saved['id'] for c in json.load(r)['comments'])
        persisted=json.loads((self.data/'comments.json').read_text())['comments']
        assert all(c['id']!=saved['id'] for c in persisted)

    def test_browser_replies_are_always_from_the_reviewer(self):
        headers={'Content-Type':'application/json','Origin':self.origin}
        note={'action':'add','videoId':'example-v1','startMs':3000,'endMs':None,'text':'Thread','author':'ai','createdAt':'2026-01-01T00:00:00Z'}
        with self.request('/api/comments',note,headers) as r:
            saved=json.load(r)['comments'][-1]
        assert saved['author']=='you'
        with self.request('/api/comments',{'action':'reply','id':saved['id'],'text':'Keep the breath','author':'ai'},headers) as r:
            replies=json.load(r)['comments'][-1]['replies']
        assert [(x['author'],x['text']) for x in replies]==[('you','Keep the breath')]

    def test_an_edit_of_text_that_changed_elsewhere_answers_with_the_text_saved_now(self):
        headers={'Content-Type':'application/json','Origin':self.origin}
        with self.request('/api/comments',{'action':'add','videoId':'example-v1','startMs':3000,'endMs':None,'text':'Old'},headers) as r:
            saved=json.load(r)['comments'][-1]
        edit={'action':'update','id':saved['id'],'text':'Theirs','textWas':'Old'}
        with self.request('/api/comments',edit,headers) as r:assert json.load(r)['comments'][-1]['text']=='Theirs'
        try:self.request('/api/comments',{**edit,'text':'Mine'},headers);raise AssertionError('the older edit was saved')
        except HTTPError as error:
            assert error.code==409 and json.load(error)=={'error':'This comment changed while you were editing it.','now':'Theirs'}
        assert server.store.comments(self.data)[-1]['text']=='Theirs'

    def test_label_changes_in_the_browser_are_always_from_the_reviewer(self):
        headers={'Content-Type':'application/json','Origin':self.origin}
        note={'action':'add','videoId':'example-v1','startMs':3000,'endMs':None,'text':'Labels'}
        with self.request('/api/comments',note,headers) as r:
            saved=json.load(r)['comments'][-1]
        with self.request('/api/comments',{'action':'update','id':saved['id'],'labels':['Music'],'author':'ai'},headers) as r:
            changed=json.load(r)['comments'][-1]
        assert changed['labels']==['Music'] and changed['labelsEditedAt']==changed['updatedAt']

    def test_undo_brings_a_comment_back_with_a_reply_the_page_had_not_seen(self):
        headers={'Content-Type':'application/json','Origin':self.origin}
        added=server.store.apply(self.data,{'action':'add','videoId':'example-v1','startMs':1000,'text':'Mix','author':'ai','labels':['Music']})[1]
        # The page last refreshed here; the agent answers just before the reviewer presses Delete.
        server.store.apply(self.data,{'action':'reply','id':added['id'],'text':'Fixed','author':'ai','status':'done'})
        saved=server.store.comments(self.data)[-1]
        with self.request('/api/comments',{'action':'delete','id':added['id']},headers) as r:
            answer=json.load(r)
            assert list(answer)==['comments'] and all(c['id']!=added['id'] for c in answer['comments'])
        with self.request('/api/comments',{'action':'restore','id':added['id']},headers) as r:
            answer=json.load(r)
            assert list(answer)==['comments'] and answer['comments'][-1]==saved
        assert (saved['author'],saved['status'],saved['replies'][0]['text'])==('ai','done','Fixed')
        server.store.apply(self.data,{'action':'delete','id':added['id']})

    def test_a_deleted_comment_shows_nowhere_in_the_page(self):
        headers={'Content-Type':'application/json','Origin':self.origin}
        added=server.store.apply(self.data,{'action':'add','videoId':'example-v1','startMs':1000,'text':'Gone for good'})[1]
        with self.request('/api/comments',{'action':'delete','id':added['id']},headers) as r:
            assert b'Gone for good' not in r.read()
        with self.request('/api/comments') as r:
            assert b'Gone for good' not in r.read()

    def test_the_browser_cannot_restore_a_comment_that_was_never_deleted(self):
        headers={'Content-Type':'application/json','Origin':self.origin}
        before=server.store.comments(self.data)
        comment={'id':'made-up','videoId':'example-v1','startMs':1000,'endMs':None,'text':'Mix','author':'ai'}
        try:self.request('/api/comments',{'action':'restore','id':'made-up','comment':comment},headers)
        except HTTPError as error:assert error.code==400 and json.load(error)['error']==server.store.MESSAGES['restoreComment']
        else:raise AssertionError('The server restored a comment that was never deleted')
        assert server.store.comments(self.data)==before

    def test_page_reports_what_the_reviewer_is_watching(self):
        headers={'Content-Type':'application/json','Origin':self.origin}
        with self.request('/api/view',{'videoId':'example-v1','playheadMs':1234.4},headers) as r:
            assert json.load(r)['ok']
        view=json.loads((self.data/'view.json').read_text())
        assert (view['videoId'],view['playheadMs'])==('example-v1',1234)
        with self.request('/api/view-request') as r:
            assert json.load(r)=={}

    def test_browser_saves_a_change_request_and_refuses_a_bad_one(self):
        headers={'Content-Type':'application/json','Origin':self.origin}
        note={'action':'add','videoId':'example-v1','startMs':1000,'endMs':2000,'text':'Tighten this','editRequest':{'type':'change','quote':'two words','firstWordId':'W1','lastWordId':'W2','wordIds':['W1','W2']}}
        with self.request('/api/comments',note,headers) as r:saved=json.load(r)['comments'][-1]
        assert saved['editRequest']['type']=='change' and saved['editRequest']['wordIds']==['W1','W2']
        assert (saved['editRequest']['startFrame'],saved['editRequest']['endFrame'])==(30,60)
        try:self.request('/api/comments',{**note,'editRequest':{'type':'change','wordIds':'W1'}},headers)
        except HTTPError as error:assert error.code==400
        else:raise AssertionError('A malformed change request was accepted')

    def test_large_change_request_preserves_every_word_id_and_unicode_quote(self):
        ids=[f'word-{i:04d}-'+'x'*26 for i in range(1700)]
        quote='Привет '*400
        note={'action':'add','videoId':'example-v1','startMs':1000,'endMs':2000,'text':'Long selection','editRequest':{'type':'change','quote':quote,'firstWordId':ids[0],'lastWordId':ids[-1],'wordIds':ids}}
        assert len(json.dumps(note).encode())>65536
        with self.request('/api/comments',note,{'Content-Type':'application/json','Origin':self.origin}) as response:
            saved=json.load(response)['comments'][-1]
        assert saved['editRequest']['wordIds']==ids
        assert saved['editRequest']['quote']==quote

    def test_invalid_range_is_rejected(self):
        note={'action':'add','videoId':'example-v1','startMs':2000,'endMs':1000,'text':'Example','createdAt':'now'}
        try:self.request('/api/comments',note,{'Content-Type':'application/json','Origin':self.origin})
        except HTTPError as error:assert error.code==400
        else:raise AssertionError('Invalid range was accepted')

    def test_cross_origin_write_is_rejected(self):
        try:self.request('/api/comments',{'action':'add'},{'Content-Type':'application/json','Origin':'https://example.org'})
        except HTTPError as error:assert error.code==403
        else:raise AssertionError('Cross-origin write was accepted')

    def test_unconfigured_file_is_not_served(self):
        try:self.request('/media/missing')
        except HTTPError as error:assert error.code==404
        else:raise AssertionError('Unconfigured media was served')

    def test_loudness_is_measured_once_per_file_version_and_sent_as_bytes(self):
        import shutil;shutil.rmtree(self.data/'loudness',ignore_errors=True)
        with mock.patch.object(loudness,'measure',return_value=bytes([200,40,38])) as measure:
            for _ in range(2):
                with self.request('/api/loudness/example-v1') as r:
                    assert r.headers['Content-Type']=='application/octet-stream'
                    assert r.read()==bytes([200,40,38])
        assert measure.call_count==1,'the second request reads the kept result'
        try:self.request('/api/loudness/nope')
        except HTTPError as error:assert error.code==404
        else:raise AssertionError('Measured an unknown video')

    def test_loudness_without_ffmpeg_or_sound_says_so(self):
        import shutil;shutil.rmtree(self.data/'loudness',ignore_errors=True)
        for problem,code in ((media_tools.ToolMissing('ffmpeg',windows=False),503),(loudness.NoSound('no audio stream'),422)):
            with mock.patch.object(loudness,'measure',side_effect=problem):
                try:self.request('/api/loudness/example-v1')
                except HTTPError as error:assert error.code==code,(problem,error.code);assert 'error' in json.loads(error.read())
                else:raise AssertionError('Answered without loudness')
        assert not list((self.data/'loudness').glob('*.bin')),'nothing is kept from a failed measurement'

    def test_every_file_the_page_imports_is_served_with_its_type(self):
        # A module the server refuses stops the whole page, so each local import of a page module must be served:
        # the cut preferences file too, as JSON, which a browser only takes as a module with a JSON type.
        web=Path(server.__file__).resolve().parent/'web'
        imported={name for path in web.glob('*.js') for name in re.findall(r'''from\s*['"]\./([^'"]+)['"]''',path.read_text(encoding='utf-8'))}
        assert 'cut-preferences.json' in imported,imported
        for name in sorted(imported):
            with self.request('/'+name) as r:
                kind=r.headers['Content-Type'].split(';')[0]
                assert kind==('application/json' if name.endswith('.json') else 'text/javascript'),(name,kind)
                assert r.read()==(web/name).read_bytes(),name

    def test_only_page_files_in_the_web_folder_are_served(self):
        with tempfile.TemporaryDirectory() as folder:
            web=Path(folder)/'web';(web/'demo').mkdir(parents=True);(web/'.private').mkdir()
            for name in ('index.html','new-module.js','demo/clip.mp4','notes.txt','.hidden.js','.private/secret.js','../outside.js'):
                (web/name).write_text(name,encoding='utf-8')
            port=self.httpd.server_port
            with mock.patch.object(server,'WEB',web):
                for path,name in (('/','index.html'),('/index.html','index.html'),('/new-module.js?v=2','new-module.js'),('/demo/clip.mp4','demo/clip.mp4')):
                    assert self.raw_request(f'127.0.0.1:{port}',path)==(200,name.encode()),path
                for path in ('/missing.js','/demo','/notes.txt','/.hidden.js','/.private/secret.js','/../outside.js','/demo/../../outside.js',
                             '/%2e%2e/outside.js','/..\\outside.js',str(Path(folder)/'outside.js')):
                    assert self.raw_request(f'127.0.0.1:{port}',path)[0]==404,path

    def test_the_demo_video_is_served_in_parts(self):
        # The browser asks for the demo video in parts, as it does for a reviewer's own video.
        movie=(Path(server.__file__).resolve().parent/'web'/'demo'/'shapes.mp4').read_bytes()
        with self.request('/demo/shapes.mp4',headers={'Range':'bytes=100-199'}) as r:
            assert (r.status,r.headers['Content-Type'])==(206,'video/mp4')
            assert r.headers['Content-Range']==f'bytes 100-199/{len(movie)}'
            assert r.read()==movie[100:200]

    def raw_request(self,host,path='/api/videos',method='GET',headers=None):
        connection=http.client.HTTPConnection('127.0.0.1',self.httpd.server_port,timeout=3)
        try:
            connection.putrequest(method,path,skip_host=True)
            if host is not None:connection.putheader('Host',host)
            for name,value in (headers or {}).items():connection.putheader(name,value)
            connection.endheaders()
            response=connection.getresponse()
            return response.status,response.read()
        finally:connection.close()

    def test_only_local_host_names_are_answered(self):
        # S1 (DNS rebinding): a website can point its own name at 127.0.0.1; the browser then sends that name as Host.
        port=self.httpd.server_port
        for host in (f'127.0.0.1:{port}',f'localhost:{port}',f'LOCALHOST:{port}'):
            assert self.raw_request(host)[0]==200,host
        for host in ('evil.example',f'evil.example:{port}',f'127.0.0.1.evil.example:{port}',f'localhost.evil.example:{port}',
                     f'192.168.1.5:{port}',f'127.0.0.1:{port+1}','127.0.0.1','localhost',f'127.0.0.1:{port}@evil.example','',None):
            for path in ('/api/videos','/api/comments','/media/example-v1','/'):
                status,body=self.raw_request(host,path)
                assert status==403,(host,path,status)
                assert b'example.mp4' not in body and b'Example' not in body
        status,_=self.raw_request(f'evil.example:{port}','/api/view','POST',{'Origin':f'http://127.0.0.1:{port}','Content-Type':'application/json','Content-Length':'2'})
        assert status==403

    def test_a_save_that_keeps_failing_gets_an_answer_instead_of_a_dropped_connection(self):
        # B3: a save that Windows kept refusing raised an error the server did not catch.
        headers={'Content-Type':'application/json','Origin':self.origin}
        with mock.patch('os.replace',side_effect=PermissionError(13,'The process cannot access the file')):
            try:self.request('/api/view',{'videoId':'example-v1','playheadMs':10},headers)
            except HTTPError as error:
                assert error.code==500,error.code
                assert 'could not be saved' in json.load(error)['error']
            else:raise AssertionError('A failed save was reported as saved')

if __name__=='__main__':unittest.main()
