"""Shared storage for review comments, used by the web server and the MCP server.

The comment rules (fields, limits, who may write and edit, messages) are in web/review-rules.json, which the browser and
the hosted Worker read too (web/review-core.js); tests/fixtures/review-rule-cases.json is run against both."""
from pathlib import Path
import hashlib, json, math, os, re, uuid
from fractions import Fraction
from datetime import datetime, timezone
import file_store
import media_tools
from time_format import frame as frame_at, round_half_up, timecode

ROOT=Path(__file__).resolve().parent
RULES=json.loads((ROOT/'web'/'review-rules.json').read_text(encoding='utf-8'))
MESSAGES=RULES['messages'];LIMITS=RULES['limits']
AUTHORS=tuple(RULES['authors'])
SECONDS,TIMECODE,VIDEO_ID=(re.compile(RULES['patterns'][name]) for name in ('seconds','timecode','videoId'))

def round3(value):
    """Three decimals, halves up, as the browser rounds source frames."""
    return round_half_up(value*1000)/1000

def first(*values):
    """The first value that is not None, as JavaScript's ?? picks."""
    return next((value for value in values if value is not None),None)

def whole_number(value):
    """An int, also one written with a decimal point (5.0), as JavaScript's Number.isInteger accepts; else None."""
    if isinstance(value,bool):return None
    if isinstance(value,int):return value
    if isinstance(value,float) and value.is_integer():return int(value)
    return None

def finite_number(value):
    return isinstance(value,(int,float)) and not isinstance(value,bool) and math.isfinite(value)

def data_dir(path=None):
    directory=Path(path or os.environ.get('VIDEO_REVIEW_DATA_DIR') or ROOT/'data').expanduser().resolve()
    directory.mkdir(parents=True,exist_ok=True)
    for name,initial in [('manifest.json',[]),('comments.json',{'comments':[]})]:
        if not (directory/name).exists():(directory/name).write_text(json.dumps(initial,indent=2),encoding='utf-8')
    return directory

def now():return datetime.now(timezone.utc).isoformat()
read=file_store.read_json
write=file_store.write_json

def locked(path):
    """One program or thread at a time on this data file (file_store's lock, its own per file, so the browser and the
    AI never overwrite each other's changes). Held by another program past file_store.LOCK_WAIT_SECONDS: a ValueError
    to show."""
    return file_store.locked(file_store.lock_for(path),busy=f'{Path(path).name} is busy; try again in a moment.')

def videos(directory):return read(directory/'manifest.json',[])
def comments(directory):return read(directory/'comments.json',{'comments':[]})['comments']
def find_video(directory,video_id):
    video=next((x for x in videos(directory) if x['id']==video_id),None)
    if not video:raise ValueError(MESSAGES['unknownVideo'])
    return video

def newest_videos(entries):
    """The newest version of every video. An older version is an entry of its own whose versionOf names the video it was."""
    return [v for v in entries if not v.get('versionOf')]

def versions_of(entries,video_id):
    """Every version of one video, newest first, from the id of any of them."""
    main=next((v.get('versionOf') for v in entries if v['id']==video_id),None) or video_id
    older=[v for v in entries if v.get('versionOf')==main]
    return [v for v in entries if v['id']==main]+sorted(older,key=lambda v:v['version'],reverse=True)

def version_number(entries,video):
    """1 for the first version of a video, counting up. The newest has no number of its own: it is one past the older ones."""
    return video.get('version') or 1+max([v['version'] for v in entries if v.get('versionOf')==video['id']],default=0)

def parse_time(value):
    """Milliseconds from an int, or from h:mm:ss.mmm, m:ss.mmm or seconds."""
    if value is None or value=='':return None
    if isinstance(value,bool) or (isinstance(value,float) and not math.isfinite(value)):raise ValueError(MESSAGES['time'])
    if isinstance(value,(int,float)):return round_half_up(value)
    text=str(value).strip(RULES['trimCharacters'])
    if SECONDS.fullmatch(text):return round_half_up(float(text)*1000)
    m=TIMECODE.fullmatch(text)
    if not m or int(m[3])>59 or (m[1] and int(m[2])>59):raise ValueError(MESSAGES['timeFormat'])
    return (int(m[1] or 0)*3600+int(m[2])*60+int(m[3]))*1000+int((m[4] or '0').ljust(3,'0'))

def source_spans(video,start_ms,end_ms):
    fps=video['fps'];start=start_ms*fps/1000;end=(end_ms if end_ms is not None else start_ms)*fps/1000;cursor=0;spans=[]
    for a,b in video.get('keepRanges') or []:
        finish=cursor+b-a
        if end_ms is None:
            if cursor<=start<finish:spans.append({'sourceFrame':round3(a+start-cursor),'sourceMs':round3((a+start-cursor)*1000/fps)})
        elif start<finish and end>cursor:
            lo=a+max(0,start-cursor);hi=a+min(b-a,end-cursor)
            spans.append({'sourceStartFrame':round3(lo),'sourceEndFrame':round3(hi),'sourceStartMs':round3(lo*1000/fps),'sourceEndMs':round3(hi*1000/fps)})
        cursor=finish
    return spans

def thread(comment):
    """Replies, with a legacy single `resolution` shown as an AI reply."""
    replies=list(comment.get('replies') or [])
    if comment.get('resolution') and not any(r.get('legacy') for r in replies):
        replies.insert(0,{'id':'resolution','author':RULES['agentAuthor'],'text':comment['resolution'],'createdAt':comment.get('updatedAt') or comment.get('createdAt'),'legacy':True})
    return replies

def agent_request(video,c):
    """What the reviewer asked an agent to do, in one field: the comment's current text is the instruction."""
    e=c['editRequest'];fps=video['fps'];end=c.get('endMs')
    return {'type':'change','instruction':c['text'],'quote':e.get('quote'),'wordIds':e.get('wordIds') or [],'firstWordId':e.get('firstWordId'),'lastWordId':e.get('lastWordId'),
        'startFrame':frame_at(c['startMs'],fps),'endFrame':frame_at(end,fps) if end is not None else None,
        'sourceSpans':first(c.get('sourceSpans'),e.get('sourceSpans'),source_spans(video,c['startMs'],end)),'transcriptRevision':e.get('transcriptRevision'),**({'cutId':e['cutId']} if e.get('cutId') else {})}

def describe(video,c):
    """A comment with everything an editor needs: timecodes, frames and original-source mapping."""
    fps=video['fps'];request=c.get('editRequest')
    return {'id':c['id'],'videoId':c.get('videoId'),'status':c['status'],'author':c.get('author') or RULES['pageAuthor'],'text':c['text'],'labels':c.get('labels',[]),
        'start':timecode(c['startMs']),'end':timecode(c['endMs']) if c.get('endMs') is not None else None,
        'startMs':c['startMs'],'endMs':c.get('endMs'),'startFrame':frame_at(c['startMs'],fps),
        'endFrame':frame_at(c['endMs'],fps) if c.get('endMs') is not None else None,
        'sourceSpans':first(c.get('sourceSpans'),(request or {}).get('sourceSpans'),source_spans(video,c['startMs'],c.get('endMs'))),
        **({'editRequest':request} if request is not None else {}),
        **({'agentRequest':agent_request(video,c)} if (request or {}).get('type')=='change' else {}),
        'replies':[{'author':r['author'],'text':r['text'],'createdAt':r.get('createdAt')} for r in thread(c)],
        'createdAt':c.get('createdAt')}

def check_text(text):
    if text is None:text=''
    if not isinstance(text,str):raise ValueError(MESSAGES['text'])
    text=text.strip(RULES['trimCharacters'])
    if not text or len(text)>LIMITS['textLength']:raise ValueError(MESSAGES['text'])
    return text

def check_author(author):
    if author not in AUTHORS:raise ValueError(MESSAGES['author'])
    return author

def check_keep_ranges(ranges):
    if not isinstance(ranges,list) or not all(isinstance(r,list) and len(r)==2 and all(finite_number(x) for x in r) and 0<=r[0]<r[1] for r in ranges):
        raise ValueError(MESSAGES['keepRanges'])
    return ranges

def check_render(duration_ms=None,keep_ranges=None):
    """The new duration and keepRanges the agent sends after re-rendering a video under the same file name."""
    changes={}
    if duration_ms is not None:
        duration=parse_time(duration_ms)
        if duration is None or duration<=0:raise ValueError(MESSAGES['duration'])
        changes['durationMs']=duration
    if keep_ranges is not None:changes['keepRanges']=check_keep_ranges(keep_ranges)
    return changes

def check_edit_request(request,video,start,end):
    if not isinstance(request,dict) or request.get('type') not in RULES['editRequestTypes']:raise ValueError(MESSAGES['editRequest'])
    result={'type':request['type']}
    for key in RULES['selectionFields']:
        if request.get(key) is not None:
            if not isinstance(request[key],str) or len(request[key])>(LIMITS['quoteLength'] if key=='quote' else LIMITS['idLength']):raise ValueError(MESSAGES['selection'])
            result[key]=request[key]
    result['sourceSpans']=source_spans(video,start,end)
    if request['type']=='change':
        ids=first(request.get('wordIds'),[])
        if not isinstance(ids,list) or len(ids)>LIMITS['wordIds'] or any(not isinstance(i,str) or len(i)>LIMITS['idLength'] for i in ids):raise ValueError(MESSAGES['wordIds'])
        result.update(wordIds=list(ids),startFrame=frame_at(start,video['fps']),endFrame=frame_at(end,video['fps']) if end is not None else None)
    if request['type']=='restore':
        a,b,d=(request.get(k) for k in ['sourceStartMs','sourceEndMs','sourceDurationMs'])
        if not all(finite_number(t) for t in [a,b,d]) or not 0<=a<b<=d<=LIMITS['sourceDurationMs']:raise ValueError(MESSAGES['restoreRange'])
        result.update(sourceStartMs=round_half_up(a),sourceEndMs=round_half_up(b),sourceDurationMs=round_half_up(d))
        if request.get('sourceId') is not None:
            if not isinstance(request['sourceId'],str) or len(request['sourceId'])>LIMITS['idLength']:raise ValueError(MESSAGES['sourceId'])
            result['sourceId']=request['sourceId']
        result['sourceSpans']=[{'sourceStartFrame':round3(a*video['fps']/1000),'sourceEndFrame':round3(b*video['fps']/1000),'sourceStartMs':round3(a),'sourceEndMs':round3(b)}]
    return result

def transcript_path(directory,video_id):
    find_video(directory,video_id)
    if not VIDEO_ID.fullmatch(video_id):raise ValueError('Invalid video id')
    return directory/'transcripts'/(video_id+'.json')

def get_transcript(directory,video_id):
    return read(transcript_path(directory,video_id),None)

def page_transcript(directory,video_id):
    """A transcript for the page, with the version it was read on, which the page sends back with its cuts. The version is
    read first: with a new render in between, those cuts are refused instead of landing on it."""
    entries=videos(directory);video=next((v for v in entries if v['id']==video_id),None);saved=get_transcript(directory,video_id)
    return {**saved,'onVersion':version_number(entries,video)} if video and isinstance(saved,dict) else saved

def library_transcript(directory,video_id):
    """A video's transcript for the lists that go over every video: one that cannot be read counts as none, so it does
    not take the rest of the library with it. Opening that video still says what is wrong."""
    try:saved=get_transcript(directory,video_id)
    except (ValueError,OSError):return {}
    words=saved.get('words') if isinstance(saved,dict) else 0
    readable=words is None or isinstance(words,list) and all(isinstance(w,dict) and isinstance(w.get('text'),str) and isinstance(w.get('startMs'),(int,float)) for w in words)
    return saved if readable else {}

def words_version(directory,video_id):
    """Changes when the transcript or its preview cuts change, so an open page loads what another tab or an agent saved.
    None while there is no transcript."""
    path=directory/'transcripts'/(video_id+'.json');stamp=file_version(path)
    if stamp is None:return None
    if WORDS_SEEN.get(path,('',''))[0]!=stamp:
        WORDS_SEEN[path]=(stamp,hashlib.sha256(json.dumps(library_transcript(directory,video_id),sort_keys=True).encode('utf-8')).hexdigest()[:16])
    return WORDS_SEEN[path][1]
WORDS_SEEN={}

def search_library(directory,query=''):
    term=query.strip().casefold()[:200];results=[]
    for video in newest_videos(videos(directory)):
        words=library_transcript(directory,video['id']).get('words') or []
        text=' '.join(w['text'] for w in words);position=text.casefold().find(term) if term else -1
        at=None;snippet=''
        if position>=0:
            offset=0;index=0
            while index<len(words)-1 and offset+len(words[index]['text'])<=position:
                offset+=len(words[index]['text'])+1;index+=1
            at=words[index]['startMs'];snippet=' '.join(w['text'] for w in words[max(0,index-3):index+11])
        if not term or term in (video['title']+' '+video['label']+' '+video.get('fileName','')).casefold() or position>=0:
            results.append({'id':video['id'],'title':video['title'],'label':video['label'],'atMs':at,'snippet':snippet})
    return results

def archive_video(directory,video_id):
    """Takes a video out of the library with all its versions, whichever version's id is given."""
    with locked(directory/'manifest.json'):
        manifest=videos(directory);family=versions_of(manifest,video_id)
        if not family:raise ValueError(MESSAGES['unknownVideo'])
        ids={v['id'] for v in family}
        archive=[v for v in read(directory/'library-archive.json',[]) if v['id'] not in ids]+family
        write(directory/'library-archive.json',archive)
        write(directory/'manifest.json',[v for v in manifest if v['id'] not in ids])
    # Comments, transcripts and the media files are kept intact.
    return family[0]

def restore_video(directory,video_id):
    with locked(directory/'manifest.json'):
        manifest=videos(directory);archive=read(directory/'library-archive.json',[])
        family=versions_of(archive,video_id)
        if not family:raise ValueError('No archived video found')
        there={v['id'] for v in manifest};ids={v['id'] for v in family}
        write(directory/'manifest.json',manifest+[v for v in family if v['id'] not in there])
        write(directory/'library-archive.json',[v for v in archive if v['id'] not in ids])
    return family[0]

def add_local_video(directory,path,title=''):
    media=Path(path).expanduser().resolve()
    if not media.is_file() or media.suffix.lower() not in ['.mp4','.mov','.m4v','.webm','.mkv','.avi']:
        raise ValueError('Enter the full path to an existing video file')
    existing=same_file(videos(directory),media)
    if existing:return existing
    try:
        result=media_tools.run('ffprobe',['-v','error','-show_streams','-show_format','-of','json',str(media)],timeout=30)
        if result.returncode!=0:raise ValueError()
        info=json.loads(result.stdout);video=next(s for s in info['streams'] if s['codec_type']=='video')
        fps=float(Fraction(video.get('avg_frame_rate') or video['r_frame_rate']))
        duration=round(float(info['format'].get('duration') or video['duration'])*1000)
        if not math.isfinite(fps) or fps<=0 or duration<=0:raise ValueError()
    except media_tools.ToolMissing as error:
        raise ValueError(str(error)) from None
    except (media_tools.ToolTimedOut,ValueError,KeyError,StopIteration,ZeroDivisionError):
        raise ValueError('Could not read this video. Try an H.264 MP4 exported from Resolve.')
    name=title.strip()[:120] or media.stem
    item=video_item({'id':'video-'+uuid.uuid4().hex[:12],'title':name,'label':name+' · '+media.name,'path':str(media),'fps':fps,'durationMs':duration})
    return add_to_manifest(directory,item,reuse_same_file=True)

def same_file(manifest,media):
    return next((x for x in manifest if x['path'] and Path(x['path']).resolve()==media),None)

def save_transcript(directory,video_id,data,edits_only=False):
    """Saves a word-timed transcript for a video. edits_only: a save of its preview cuts only, as the page sends after a
    Delete, Undo or Restore. Only its cut list is written, applied to the newest cuts, and it is refused when the saved
    words are no longer the ones those cuts were made on (a new render or an import came in meanwhile), so the page never
    writes its old copy over newer words, joins or labels. It is refused too when onVersion, the version they were made on,
    is no longer this one (a new render with the same words). Without edits_only the reviewer's cuts stay too, as long as
    the render and its mapping are the same (_keep_cuts)."""
    video=find_video(directory,video_id)
    path=transcript_path(directory,video_id);path.parent.mkdir(parents=True,exist_ok=True)
    with locked(path):
        if edits_only:
            # Changed words are checked first: after a shorter render the old words are longer than the video, and the
            # page must hear that the words changed, so it loads the newer ones.
            if not isinstance(data,dict) or not isinstance(data.get('words'),list):
                raise ValueError('A word-timed transcript is required')
            saved=read(path,None)
            # update_render makes a new version under this same lock.
            version=version_number(videos(directory),video)
            if not same_words(saved,data) or data.get('onVersion') not in (None,version):raise ValueError(MESSAGES['transcriptChanged'])
            # A page from before that field cannot say which version its cuts are for.
            if data.get('onVersion') is None and version>1:raise ValueError(MESSAGES['oldPage'])
            result={**saved,'draftEdits':_on_newest_cuts(data,_clean_transcript(video,data)['draftEdits'],_cut_list(saved.get('draftEdits')),video)}
            write(path,result)
            # An edits-only save changes no render, as storeTranscript in web/transcript-core.js returns before applyRender.
            return result
        result=_clean_transcript(video,data)
    count=len(versions_of(videos(directory),video_id))
    # The render first: when the file turns out to be a new one, the older version keeps the transcript saved so far.
    update_render(directory,video_id,None,result.get('keepRanges'),correction=True)
    same_render=count==len(versions_of(videos(directory),video_id))
    # For the same render and mapping nothing has changed yet, so a refusal here leaves everything as it was.
    with locked(path):
        if same_render:_keep_cuts(directory,read(path,None),result,data,video)
        write(path,result)
    return result

def merge_cuts(was,mine,saved,duration,fps):
    """Applies one save to the newest cuts, as web/cut-core.js mergeCuts does: was is the list the save started from,
    mine the list it sends, saved the list there now. What changed elsewhere since stays. None when both changed the
    same stretch, or when together nothing would be left to play."""
    before,here,there=({e['id']:e for e in cuts} for cuts in (was,mine,saved))
    def changed(cuts):return [i for i in {**before,**cuts} if before.get(i)!=cuts.get(i)]
    def agreed(i):return here.get(i)==there.get(i)
    ours,theirs=changed(here),changed(there)
    def spans(cuts,i):return [e for e in (before.get(i),cuts.get(i)) if e]
    def touch(a,b):return any(x['startMs']<y['endMs'] and y['startMs']<x['endMs'] for x in spans(here,a) for y in spans(there,b))
    if any(not (agreed(a) and agreed(b)) and touch(a,b) for a in ours for b in theirs):return None
    merged=[here[e['id']] if e['id'] in ours else e for e in saved if e['id'] not in ours or e['id'] in here]
    for i,cut in enumerate(mine):
        if cut['id'] not in ours or cut['id'] in there:continue
        # A new cut comes last, so Undo takes it back first. One put back, or split off, stands behind the one before it.
        previous=mine[i-1]['id'] if i else None
        if previous not in ours and not any(e['id'] in before for e in mine[i+1:]):merged.append(cut)
        else:merged.insert(next((n for n,e in enumerate(merged) if e['id']==previous),-1)+1,cut)
    def empty(cuts):
        left=duration;end=0
        for e in sorted(cuts,key=lambda e:e['startMs']):
            left-=max(0,e['endMs']-max(end,e['startMs']));end=max(end,e['endMs'])
        return left<1000/fps
    return None if empty(merged) and not empty(mine) else merged

def _on_newest_cuts(data,sent,saved,video,was=None):
    """The cut list of a save, applied to the newest cuts. draftEditsWas is the list the save started from; a page from
    before that field sends none, and replaces the list."""
    if was is None:
        if data.get('draftEditsWas') is None:return sent
        was=_cut_list(data['draftEditsWas'])
    merged=merge_cuts(was,sent,saved,video['durationMs'],video['fps'])
    if merged is None:raise ValueError(MESSAGES['cutsChanged'])
    return _cut_list(merged)

def _keep_cuts(directory,saved,result,data,video):
    """Words sent again for the same render and mapping keep the reviewer's cuts, as keepCuts in web/transcript-core.js
    does. draftEdits next to them may add cuts, and may only change or clear saved ones when draftEditsWas says which
    cuts it replaces: a cut undone since stays undone. The first words of a new render that had the earlier ones until
    now (carried) leave the cuts of that version there."""
    def mapping(t):return first(t.get('keepRanges'),video.get('keepRanges'))
    if not isinstance(saved,dict) or mapping(saved)!=mapping(result):return
    def fit(cuts):return _cuts_on_words(_cut_list(cuts),saved.get('words') or [],result['words'])
    own=saved.get('draftEdits') or []
    if data.get('draftEdits') is not None and data.get('draftEditsWas') is not None:
        result['draftEdits']=_on_newest_cuts(data,_cut_list(data['draftEdits'],video['durationMs']),fit(own),video,fit(data['draftEditsWas']));return
    if saved.get('carried') and not same_words(saved,{**result,'keepRanges':saved.get('keepRanges')}):
        family=versions_of(videos(directory),video['id']);place=next(i for i,v in enumerate(family) if v['id']==video['id'])+1
        older=read(directory/'transcripts'/(family[place]['id']+'.json'),None) if place<len(family) else None
        own=[e for e in own if e not in ((older or {}).get('draftEdits') or [])]
    kept=fit(own)
    if not kept:return
    if data.get('draftEdits') is None:result['draftEdits']=kept
    elif any(e not in result['draftEdits'] for e in kept):raise ValueError(MESSAGES['cutsKept'])

def _cuts_on_words(cuts,before,words):
    """The same cuts on corrected words of the same render: a cut keeps its times, and holds the words spoken in them."""
    was,new=({w['id']:(w['startMs'],w['endMs']) for w in words_} for words_ in (before,words))
    def fit(e):
        same=all(i in new and new[i]==was.get(i) for i in e['wordIds'])
        held=e['wordIds'] if same else [w['id'] for w in words if e['startMs']<=(w['startMs']+w['endMs'])/2<e['endMs']]
        return {**e,'wordIds':held,**({'takenIn':[fit(x) for x in e['takenIn']]} if 'takenIn' in e else {})}
    return [fit(e) for e in cuts]

def same_words(saved,transcript):
    """True when the saved transcript has the words (ids, text and times) and the source mapping transcript was made on,
    as web/transcript-core.js sameWords checks it."""
    def words(t):
        if not isinstance(t,dict) or not isinstance(t.get('words'),list):return None
        return [[w.get('id'),w.get('text'),w.get('startMs'),w.get('endMs')] if isinstance(w,dict) else None for w in t['words']],t.get('keepRanges')
    return words(saved) is not None and words(saved)==words(transcript)

def _clean_transcript(video,data):
    """The transcript as it is saved, checked against the video; a ValueError says what is wrong."""
    if not isinstance(data,dict) or not isinstance(data.get('words'),list) or not 0<len(data['words'])<=50000:
        raise ValueError('A word-timed transcript is required')
    previous=-1;ids=set();words=[]
    for word in data['words']:
        if not isinstance(word,dict):raise ValueError('Invalid timed word')
        start,end=word.get('startMs'),word.get('endMs');text=word.get('text');wid=word.get('id')
        if not isinstance(text,str) or not text.strip() or len(text)>500 or not isinstance(wid,str) or not wid or len(wid)>120 or wid in ids:
            raise ValueError('Invalid transcript word or id')
        if any(isinstance(t,bool) or not isinstance(t,(int,float)) or not math.isfinite(t) for t in [start,end]) or not 0<=start<=end<=video['durationMs']+50 or start<previous:
            raise ValueError('Transcript timings do not match this video')
        previous=start;ids.add(wid)
        clean={'id':wid,'text':text.strip(),'startMs':round(start),'endMs':round(end)}
        for key in ['sourceStartMs','sourceEndMs']:
            if key in word:
                if not isinstance(word[key],(int,float)) or isinstance(word[key],bool) or not math.isfinite(word[key]) or word[key]<0:raise ValueError('Invalid source timing')
                clean[key]=word[key]
        if 'clipId' in word:clean['clipId']=str(word['clipId'])[:120]
        words.append(clean)
    cuts=[]
    for cut in data.get('cuts',[]):
        at=cut.get('atMs')
        if isinstance(at,bool) or not isinstance(at,(int,float)) or not math.isfinite(at) or not 0<=at<=video['durationMs']:raise ValueError('Invalid transcript cut')
        cuts.append({'id':str(cut.get('id','join'))[:100],'atMs':round(at),'risk':bool(cut.get('risk'))})
    result={'schemaVersion':1,'revision':str(data.get('revision','imported'))[:120],
            'label':str(data.get('label','Word-timed transcript'))[:120],'words':words,'cuts':cuts}
    if data.get('original') is not None:
        o=data['original']
        if not isinstance(o,dict) or isinstance(o.get('durationMs'),bool) or not isinstance(o.get('durationMs'),(int,float)) or not math.isfinite(o['durationMs']) or not 0<o['durationMs']<=LIMITS['sourceDurationMs'] or not isinstance(o.get('words'),list) or not 0<len(o['words'])<=50000:raise ValueError('Invalid original transcript')
        raw=[];raw_ids=set();previous=-1
        for w in o['words']:
            if not isinstance(w,dict):raise ValueError('Invalid original word')
            a,b=w.get('startMs'),w.get('endMs');wid,text=w.get('id'),w.get('text')
            if not isinstance(wid,str) or not wid or len(wid)>120 or wid in raw_ids or not isinstance(text,str) or not text.strip() or len(text)>500:raise ValueError('Invalid original word')
            if any(isinstance(t,bool) or not isinstance(t,(int,float)) or not math.isfinite(t) for t in [a,b]) or not 0<=a<=b<=o['durationMs']+50 or a<previous:raise ValueError('Invalid original word timing')
            raw.append({'id':wid,'text':text.strip(),'startMs':round(a),'endMs':round(b)});raw_ids.add(wid);previous=a
        if any(w['id'] not in raw_ids for w in words):raise ValueError('Original and review word IDs do not match')
        result['original']={'durationMs':round(o['durationMs']),'label':str(o.get('label','Original recording'))[:120],'sourceId':str(o.get('sourceId',''))[:120],'words':raw}
    result['draftEdits']=_cut_list(data.get('draftEdits'),video['durationMs'])
    if data.get('keepRanges') is not None:
        ranges=data['keepRanges'];fps=data.get('fps')
        if isinstance(fps,bool) or not isinstance(fps,(int,float)) or not math.isfinite(fps) or fps<=0 or abs(fps-video['fps'])>.001:raise ValueError('The transcript frame rate does not match this video')
        if not isinstance(ranges,list) or not ranges or not all(isinstance(r,list) and len(r)==2 and all(isinstance(x,(int,float)) and not isinstance(x,bool) and math.isfinite(x) for x in r) and 0<=r[0]<r[1] for r in ranges):raise ValueError('Invalid transcript source mapping')
        if abs(sum(b-a for a,b in ranges)/fps*1000-video['durationMs'])>1000/fps:raise ValueError('The source mapping belongs to a different cut')
        result['keepRanges']=ranges;result['fps']=fps
    return result

def _cut_list(edits,duration=math.inf):
    """A list of preview cuts as it is saved, checked against the video's length when that is given."""
    edits=[] if edits is None else edits
    if not isinstance(edits,list) or len(edits)>5000:raise ValueError('Invalid preview cuts')
    held=[0]

    # takenIn: the cuts one Delete joined into its own cut, kept only so its Undo puts them back; they cut nothing.
    def edit_list(edits,depth):
        clean=[];edit_ids=set()
        for edit in edits:
            if not isinstance(edit,dict):raise ValueError('Invalid preview cut')
            eid=edit.get('id');start=edit.get('startMs');end=edit.get('endMs');word_ids=edit.get('wordIds')
            if not isinstance(eid,str) or not eid or len(eid)>120 or eid in edit_ids:raise ValueError('Invalid preview cut id')
            if any(isinstance(t,bool) or not isinstance(t,(int,float)) or not math.isfinite(t) for t in [start,end]) or not 0<=start<end<=duration or round(end)<=round(start):raise ValueError('Preview cut lies outside video')
            if not isinstance(word_ids,list) or any(not isinstance(w,str) or len(w)>120 for w in word_ids):raise ValueError('Invalid removed word IDs')
            edit_ids.add(eid)
            item={'id':eid,'startMs':round(start),'endMs':round(end),'wordIds':word_ids,
                  'quote':str(edit.get('quote',''))[:LIMITS['quoteLength']],'kind':'pause' if edit.get('kind')=='pause' else 'words',
                  'commentId':edit.get('commentId') if isinstance(edit.get('commentId'),str) else None}
            at=edit.get('at')
            if isinstance(at,int) and not isinstance(at,bool) and 0<=at<=5000:item['at']=at
            taken=edit.get('takenIn')
            if taken is not None:
                if not isinstance(taken,list) or depth>=50:raise ValueError('Invalid preview cuts')
                held[0]+=len(taken)
                if held[0]>5000:raise ValueError('Invalid preview cuts')
                if taken:item['takenIn']=edit_list(taken,depth+1)
            clean.append(item)
        return clean
    return edit_list(edits,0)

def check_labels(labels):
    if not isinstance(labels,list) or any(label not in RULES['labels'] for label in labels):
        raise ValueError(MESSAGES['labels'])
    return [label for label in RULES['labels'] if label in labels]

class TextChanged(ValueError):
    """An edit started from text that is no longer there; now is the text saved since."""
    def __init__(self,now):super().__init__(MESSAGES['textChanged']);self.now=now

def check_reply_id(value):
    if value is not None and (not isinstance(value,str) or not value or len(value)>LIMITS['idLength']):raise ValueError(MESSAGES['replyId'])
    return value

def apply(directory,cmd):
    """Apply one change to comments.json atomically and return the saved data. The last few deleted comments stay in
    `deleted`, so Undo brings back the saved comment and not a copy from the page."""
    path=directory/'comments.json'
    with locked(path):
        data=read(path,{'comments':[]});items=data['comments'];action=cmd.get('action')
        def get(cid):
            c=next((x for x in items if x['id']==cid),None)
            if not c:raise ValueError(MESSAGES['commentNotFound'])
            return c
        if action=='add':
            video=find_video(directory,cmd.get('videoId'))
            if 'reviewContext' in cmd:
                current={'durationMs':video['durationMs'],'fps':video['fps'],'keepRanges':video.get('keepRanges'),'fileVersion':file_version(available_file(video))}
                if cmd['reviewContext']!=current:raise ValueError('The video changed. Select the words or moment again before sending this note.')
            start=whole_number(cmd.get('startMs'));end=cmd.get('endMs')
            if start is None or start<0 or start>video['durationMs']:raise ValueError(MESSAGES['timestampOutside'])
            if end is not None:
                end=whole_number(end)
                if end is None or end<=start or end>video['durationMs']:raise ValueError(MESSAGES['rangeEnd'])
            comment={'id':str(uuid.uuid4()),'videoId':video['id'],'startMs':start,'endMs':end,'text':check_text(cmd.get('text')),'category':cmd.get('category') or RULES['defaultCategory'],'status':RULES['newStatus'],'author':check_author(cmd.get('author') or RULES['pageAuthor']),'createdAt':cmd.get('createdAt') or now(),'replies':[]}
            if 'labels' in cmd:comment['labels']=check_labels(cmd['labels'])
            comment['sourceSpans']=source_spans(video,start,end)
            if cmd.get('editRequest') is not None:comment['editRequest']=check_edit_request(cmd['editRequest'],video,start,end)
            if comment.get('editRequest',{}).get('type')=='restore':comment['sourceSpans']=comment['editRequest']['sourceSpans']
            # A browser sends a request again by itself when the connection drops before the answer. The page stamps each
            # comment, so the same stamp on the same comment is that second copy.
            same=('videoId','createdAt','text','startMs','endMs','author')
            sent=next((c for c in items if all(c.get(k)==comment[k] for k in same)),None) if cmd.get('createdAt') else None
            if not sent:items.append(comment)
            result=sent or comment
        elif action=='update':
            c=get(cmd.get('id'));stamp=now()
            if 'status' in cmd and cmd['status'] not in RULES['statuses']:raise ValueError(MESSAGES['status'])
            if 'text' in cmd:
                if (c.get('author') or RULES['pageAuthor']) not in RULES['textEditableBy']:raise ValueError(MESSAGES['notYourComment'])
                text=check_text(cmd['text'])
                # As in the hosted app: textWas is the text the edit started from; another text now was saved elsewhere.
                if 'textWas' in cmd and c['text']!=cmd['textWas'] and c['text']!=text:raise TextChanged(c['text'])
                c.update(text=text,editedAt=stamp)
            if 'labels' in cmd:
                labels=check_labels(cmd['labels'])
                if 'labelsWere' in cmd:
                    # As in the hosted app: only what the reviewer changed counts, the rest stays as it is now.
                    were=check_labels(cmd['labelsWere']);current=c.get('labels') or [];picked=labels
                    labels=[x for x in RULES['labels'] if x in (current if (x in picked)==(x in were) else picked)]
                # As in the hosted app: the reviewer's label changes are dated, an agent's are not.
                if cmd.get('author')==RULES['pageAuthor'] and labels!=(c.get('labels') or []):c['labelsEditedAt']=stamp
                c['labels']=labels
            if 'status' in cmd:c['status']=cmd['status']
            c['updatedAt']=stamp;result=c
        elif action=='reply':
            c=get(cmd.get('id'));reply={'id':check_reply_id(cmd.get('replyId')) or str(uuid.uuid4()),'author':check_author(cmd.get('author') or RULES['pageAuthor']),'text':check_text(cmd.get('text')),'createdAt':now()}
            # As in the hosted app: the page gives each reply an id, so the same reply sent again is saved once.
            sent=next((r for r in c.get('replies') or [] if r.get('id')==reply['id']),None)
            if sent and any(sent.get(k)!=reply[k] for k in ('text','author')):raise ValueError(MESSAGES['replyId'])
            if not sent:
                c.setdefault('replies',[]).append(reply)
                if cmd.get('status') in RULES['statuses']:c['status']=cmd['status']
                c['updatedAt']=reply['createdAt']
            result=c
        elif action=='delete':
            c=get(cmd.get('id'));data['comments']=[x for x in items if x['id']!=c['id']];result=None
            data['deleted']=[*(x for x in data.get('deleted',[]) if x['id']!=c['id']),c][-LIMITS['deletedComments']:]
        elif action=='restore':
            deleted=data.get('deleted',[]);c=next((x for x in deleted if x['id']==cmd.get('id')),None)
            if not c or any(x['id']==c['id'] for x in items):raise ValueError(MESSAGES['restoreComment'])
            find_video(directory,c['videoId'])
            data['deleted']=[x for x in deleted if x is not c];items.append(c);result=c
        else:raise ValueError(MESSAGES['action'])
        write(path,data)
    return data,result

AGENT_FRESH_SECONDS=45

def touch_agent(directory):
    """Written every few seconds while the MCP server runs, so the page can tell whether an agent is attached."""
    write(directory/'agent-seen.json',{'pid':os.getpid(),'at':now()})

def agent_gone(directory):
    (directory/'agent-seen.json').unlink(missing_ok=True)

def agent_connected(directory):
    seen=read(directory/'agent-seen.json',None)
    if not isinstance(seen,dict) or not isinstance(seen.get('at'),str):return False
    try:age=(datetime.now(timezone.utc)-datetime.fromisoformat(seen['at'])).total_seconds()
    except ValueError:return False
    return age<=AGENT_FRESH_SECONDS

def view(directory):
    """Which version the reviewer has open in the offline app, and where the playhead is."""
    return read(directory/'view.json',{'videoId':None,'playheadMs':None})

def set_view(directory,value):
    video_id=value.get('videoId');playhead=value.get('playheadMs')
    if video_id is not None and not isinstance(video_id,str):raise ValueError('Invalid video')
    if playhead is not None and (isinstance(playhead,bool) or not isinstance(playhead,(int,float))):raise ValueError('Invalid playhead')
    write(directory/'view.json',{'videoId':video_id,'playheadMs':None if playhead is None else int(round(playhead)),'at':now()})

def request_view(directory,video_id,at_ms=None,comment_id=None):
    """Asks the open offline app to show a version; the page picks it up within a few seconds."""
    video=find_video(directory,video_id)
    if comment_id:
        c=next((x for x in comments(directory) if x['id']==comment_id),None)
        if not c or c['videoId']!=video['id']:raise ValueError('That comment is not on this video')
        if at_ms is None:at_ms=min(c['startMs'],video['durationMs'])
    if at_ms is not None and not 0<=at_ms<=video['durationMs']:raise ValueError('Time outside video')
    request={'id':str(uuid.uuid4()),'videoId':video['id'],'atMs':at_ms,'commentId':comment_id,'createdAt':now()}
    write(directory/'view-request.json',request)
    return request

def fingerprint(path):
    digest=hashlib.sha256()
    with open(path,'rb') as f:
        for chunk in iter(lambda:f.read(8*1024*1024),b''):digest.update(chunk)
    return digest.hexdigest()

def is_hash(value):
    """Whether a stored fingerprint is the file's own hash. An agent may register a video under a name of its own for
    the version instead; that says nothing about the file, so the size and time saved with it decide."""
    return bool(re.fullmatch('[0-9a-f]{64}',str(value or '')))

def file_version(path):
    """Changes when the file is replaced, so the page reloads it; None while it is missing."""
    if not path:return None  # an older version whose file was not found
    try:stat=Path(path).stat()
    except OSError:return None
    return f'{stat.st_size}-{stat.st_mtime_ns}'

def available_file(video):
    """The path of a version's file, or '' when an older version's file is gone or another video took its name: an older
    version never plays a video that is not its own. The newest version plays whatever is at its path."""
    path=video['path']
    if not path or not video.get('versionOf'):return path
    stamp=file_version(path)
    if stamp is None or stamp==video.get('fileStamp'):return path if stamp else ''
    # Moved or copied, or another video: the size rules most of those out, and the fingerprint decides.
    if stamp.split('-')[0]!=str(video.get('fileStamp')).split('-')[0]:return ''
    if not is_hash(video.get('fingerprint')):return ''
    if HASHED.get(path,('',''))[0]!=stamp:HASHED[path]=(stamp,fingerprint(path))
    return path if HASHED[path][1]==video.get('fingerprint') else ''
HASHED={}

def previous_file(item,media,given=None):
    """Where the outgoing version's file went when a new render took its place: the path the agent gave, or else the
    renamed file beside the new one, known by its fingerprint. Returns the path and the file's fingerprint. Both are
    empty when it is not there; the version is then listed without a file, never with the new one."""
    known=item.get('fingerprint')
    if given:
        path=Path(given).expanduser()
        if not path.is_file():raise ValueError('The previous file was not found')
        path=path.resolve()
        if path==Path(media).resolve():raise ValueError('The previous file is the new render; give the path the reviewed file was renamed to')
        digest=fingerprint(path);stamp=item.get('fileStamp')
        if digest!=known if is_hash(known) else known and stamp and file_version(path)!=stamp:raise ValueError('That is not the file that was reviewed; leave it out if it is gone')
        return str(path),digest
    name=Path(media);folder=name.parent;stamp=item.get('fileStamp')
    if not known or not folder.is_dir():return '',None
    others=[p for p in sorted(folder.iterdir()) if p.suffix.lower()==name.suffix.lower() and p.name!=name.name and p.is_file()]
    # The size tells a renamed file from most other videos here. An entry saved before sizes were kept looks at the
    # files with the old name in theirs first, then at the rest.
    if stamp:others=[p for p in others if str(p.stat().st_size)==stamp.split('-')[0]]
    if not is_hash(known):  # a renamed file keeps its size and time
        others=[p for p in others if stamp and file_version(p)==stamp]
        return (str(others[0].resolve()),fingerprint(others[0])) if len(others)==1 else ('',None)
    for path in sorted(others,key=lambda p:name.stem not in p.name):
        if fingerprint(path)==known:return str(path.resolve()),known
    return '',None

def update_render(directory,video_id,duration_ms=None,keep_ranges=None,previous_path=None,correction=False):
    """Records a render under a video's id: its new duration and keepRanges, after moving the comments to their places
    in the new cut. A render in a new file is a new version, and the outgoing one is kept as an older version, as
    applyRender in web/versions.js does. The file's fingerprint says whether it is a new file; without one, a new
    duration or mapping counts as a new file, except in a correction (a transcript, with or without a better mapping)."""
    changes=check_render(duration_ms,keep_ranges);video=find_video(directory,video_id)
    if not changes and not correction:return video
    if video.get('versionOf') and not correction:raise ValueError(MESSAGES['olderVersion'])
    path=directory/'manifest.json';media=video.get('path');known=video.get('fingerprint')
    stamp=file_version(media) if media and not video.get('versionOf') and Path(media).is_file() else None
    # A transcript for the file as it was last seen needs no hash of the whole video.
    unchanged=bool(stamp and known and stamp==video.get('fileStamp'))
    if correction and unchanged:digest=known
    # Hashing a long video can take a while; it happens before the lock, so nobody waits for it.
    else:digest=fingerprint(media) if stamp else None
    if correction and not changes and (digest is None or unchanged):return video
    old_file=previous_file(video,media,previous_path) if digest!=known and (is_hash(known) or not unchanged) or not known else ('',None)
    # The comments stay locked until the new mapping is saved, so a comment added meanwhile is mapped with it.
    with locked(path),locked(directory/'comments.json'),locked(directory/'transcripts'/(video_id+'.json')):
        manifest=read(path,[]);item=next((x for x in manifest if x['id']==video_id),None)
        if not item:raise ValueError(MESSAGES['unknownVideo'])
        same_path=item.get('path')==media
        ranges=changes.get('keepRanges',item.get('keepRanges'));duration=changes.get('durationMs',item['durationMs'])
        recut=duration!=item['durationMs'] or ranges!=item.get('keepRanges')
        saved=item.get('fingerprint');seen=item.get('fileStamp')
        if digest and same_path and saved and (is_hash(saved) or digest==saved):new_version=digest!=saved
        # A name the agent gave cannot be compared with the file: the same size and time mean the same file, anything
        # else means another file.
        elif digest and same_path and saved and seen:new_version=seen!=stamp
        else:new_version=not correction and recut
        data=read(directory/'comments.json',{'comments':[]})
        if new_version:
            kept=_keep_version(directory,manifest,item,[*data['comments'],*data.get('deleted',[])],*old_file);changes['arrivedAt']=now()
        if ranges!=item.get('keepRanges'):_rebase([*data['comments'],*data.get('deleted',[])],item,ranges,duration)
        if new_version:_bring_open_comments(manifest,item,[*data['comments'],*data.get('deleted',[])],ranges,duration)
        item.update(changes)
        if digest is not None and same_path:item.update(fingerprint=saved if correction and not new_version and saved and not is_hash(saved) else digest,fileStamp=stamp)
        elif new_version and same_path:
            for key in ('fingerprint','fileStamp'):item.pop(key,None)
        if new_version:manifest.append(kept)
        # The manifest first: the comments that stay behind need their version to be in it.
        file_store.write_json_together([(path,manifest),(directory/'comments.json',data)])
        # The words and preview cuts of another cut do not fit the new one; the agent sends its own.
        words=directory/'transcripts'/(video_id+'.json')
        if new_version and recut:words.unlink(missing_ok=True)
        # Until the render's own words come in, these are the ones of the version before it.
        elif new_version and words.exists():write(words,{**read(words,{}),'carried':True})
    return item

def _keep_version(directory,manifest,item,saved,old_file,digest):
    """The outgoing version of a video as an entry of its own: its length, source mapping, file and transcript as they
    are, and the comments marked done on it."""
    version=version_number(manifest,item);base=f"{item['id'][:80]}.v{version}"
    taken={v['id'] for v in manifest+read(directory/'library-archive.json',[])}
    old_id=base;n=2
    while old_id in taken:old_id=f'{base}-{n}';n+=1
    for c in saved:
        if c['videoId']==item['id'] and c.get('status','open')!='open':c['videoId']=old_id
    transcript=read(directory/'transcripts'/(item['id']+'.json'),None)
    if transcript is not None:write(directory/'transcripts'/(old_id+'.json'),transcript)
    kept={**item,'id':old_id,'path':old_file,'versionOf':item['id'],'version':version};kept.pop('fileStamp',None)
    if old_file:kept.update(fingerprint=digest,fileStamp=file_version(old_file))
    return kept

def _bring_open_comments(manifest,item,saved,ranges,duration):
    """Brings the comments still open on older versions to the newest one, each from its own version's source mapping."""
    for older in versions_of(manifest,item['id'])[1:]:
        still_open=[c for c in saved if c['videoId']==older['id'] and c.get('status','open')=='open']
        if ranges!=older.get('keepRanges'):_rebase(still_open,older,ranges,duration)
        for c in still_open:c['videoId']=item['id']

def review_ms_at(frame,ranges,fps,duration):
    """Where a frame of the original recording lands in the review file, in ms: inside a keep range it maps
    straight through; a frame that was cut snaps to the nearest kept frame, never past duration."""
    cursor=0;best=(float('inf'),0)
    for a,b in ranges or []:
        clamped=max(a,min(b,frame));distance=abs(frame-clamped)
        if distance<best[0]:best=(distance,cursor+clamped-a)
        if a<=frame<b:return round_half_up((cursor+frame-a)*1000/fps)
        cursor+=b-a
    return min(duration,round_half_up(best[1]*1000/fps))

def rebase_comments(directory,video,ranges,duration):
    """Move a video's comments to their places in a new cut, by their frames in the original recording."""
    with locked(directory/'comments.json'):
        data=read(directory/'comments.json',{'comments':[]})
        _rebase([*data['comments'],*data.get('deleted',[])],video,ranges,duration);write(directory/'comments.json',data)

def _rebase(saved,video,ranges,duration):
    """rebase_comments on comments already read by a caller that holds their lock (locks do not nest)."""
    def mapped(frame):return review_ms_at(frame,ranges,video['fps'],duration)
    for c in saved:
        if c['videoId']!=video['id']:continue
        spans=first(c.get('sourceSpans'),(c.get('editRequest') or {}).get('sourceSpans'))
        if spans is None:spans=source_spans(video,c['startMs'],c.get('endMs'))
        if not spans:continue
        c['sourceSpans']=spans;c['beforeRecut']={'startMs':c['startMs'],'endMs':c.get('endMs')}
        start=mapped(spans[0].get('sourceStartFrame',spans[0].get('sourceFrame')))
        end=mapped(spans[-1].get('sourceEndFrame',spans[-1].get('sourceFrame'))) if c.get('endMs') is not None else None
        c['startMs']=start;c['endMs']=end if end is not None and end>start else None

def register_video(directory,entry):
    """Add a new video version to the manifest. Existing IDs are never overwritten."""
    return add_to_manifest(directory,video_item(entry))

def video_item(entry):
    """A checked manifest entry, with the file's fingerprint (slow for a long video, so done before any lock)."""
    for key in ['id','title','label','path','fps','durationMs']:
        if entry.get(key) in (None,''):raise ValueError(f'Missing {key}')
    if not VIDEO_ID.fullmatch(entry['id']):raise ValueError(MESSAGES['videoIdFormat'])
    media=Path(entry['path']).expanduser()
    if not media.is_file():raise ValueError('Video file not found')
    fps=entry['fps'];duration=parse_time(entry['durationMs'])
    if not finite_number(fps) or fps<=0:raise ValueError(MESSAGES['fps'])
    if not duration or duration<=0:raise ValueError(MESSAGES['duration'])
    keep=check_keep_ranges(entry.get('keepRanges') or [[0,frame_at(duration,fps)]])
    return {'id':entry['id'],'title':entry['title'],'label':entry['label'],'path':str(media.resolve()),'fps':fps,'durationMs':duration,'fingerprint':entry.get('fingerprint') or fingerprint(media),'fileStamp':file_version(media),'keepRanges':keep}

def add_to_manifest(directory,item,reuse_same_file=False):
    """Append item under the manifest's lock. With reuse_same_file, a video already listed for the same file is
    returned instead; the check runs under the lock, so two quick adds of one file make one entry."""
    path=directory/'manifest.json'
    with locked(path):
        manifest=read(path,[])
        existing=same_file(manifest,Path(item['path'])) if reuse_same_file else None
        if existing:return existing
        if any(x['id']==item['id'] for x in manifest):raise ValueError(MESSAGES['videoIdTaken'])
        manifest.append(item);write(path,manifest)
    return item
