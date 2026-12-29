import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DEMO,LINES} from '../web/demo-data.js';
import {demoBackend} from '../web/demo.js';
import {RULES} from '../web/review-core.js';

/** Session storage for one tab. */
function tab(saved={}){const items=new Map(Object.entries(saved));return {items,getItem:key=>items.get(key)??null,setItem:(key,value)=>items.set(key,String(value)),clear:()=>items.clear()};}
const note={action:'add',videoId:DEMO.video.id,startMs:18000,text:'My own comment',labels:['Edit']};

test('the demo shows every label, both writers, an answer and a comment that is done',()=>{
  const comments=demoBackend(tab()).comments();
  assert.deepEqual([...new Set(comments.flatMap(c=>c.labels))].sort(),[...RULES.labels].sort());
  assert.deepEqual([...new Set(comments.map(c=>c.author))].sort(),['ai','you']);
  assert.ok(comments.some(c=>c.replies?.length));
  assert.deepEqual([...new Set(comments.map(c=>c.status))].sort(),['done','open']);
  assert.ok(comments.some(c=>c.endMs!=null)&&comments.some(c=>c.endMs==null),'a moment and a range');
});

test('every comment and every word lies inside the demo video',async()=>{
  const backend=demoBackend(tab()),[video]=backend.videos(),{words}=await backend.transcript(video);
  for(const c of backend.comments())assert.ok(c.startMs>=0&&(c.endMs??c.startMs)<=video.durationMs,c.text);
  assert.equal(words.map(w=>w.text).join(' '),LINES.map(line=>line[2]).join(' '));
  words.forEach((w,i)=>assert.ok(w.startMs<w.endMs&&w.startMs>=(words[i-1]?.endMs??0)&&w.endMs<=video.durationMs,w.text));
});

test('the demo video is part of the app',async()=>{
  const backend=demoBackend(tab()),{url}=await backend.media(backend.videos()[0]);
  assert.equal(readFileSync(new URL('../web'+url,import.meta.url)).subarray(4,8).toString(),'ftyp');
});

test('a change is kept for this tab and is gone in a new one',async()=>{
  const storage=tab(),backend=demoBackend(storage),count=backend.comments().length;
  assert.equal((await backend.apply(note)).at(-1).author,'you');
  const again=demoBackend(storage);
  assert.equal(again.comments().length,count+1);assert.equal(again.comments().at(-1).text,note.text);
  assert.equal(demoBackend(tab()).comments().length,count);
});

test('words cut in the demo stay cut after a reload',async()=>{
  const storage=tab(),backend=demoBackend(storage),[video]=backend.videos(),transcript=await backend.transcript(video),word=transcript.words[17];
  const cut={id:'cut-1',startMs:word.startMs,endMs:word.endMs,wordIds:[word.id],quote:word.text,kind:'words'};
  await backend.saveTranscript(video,{...transcript,draftEdits:[cut]},{editsOnly:true});
  assert.deepEqual((await demoBackend(storage).transcript(video)).draftEdits.map(e=>e.id),['cut-1']);
  assert.ok(!(await demoBackend(tab()).transcript(video)).draftEdits?.length);
});

test('a demo kept by an older version, or one that cannot be read, starts fresh',async()=>{
  const storage=tab();await demoBackend(storage).apply(note);
  const [key,kept]=[...storage.items][0],count=DEMO.comments.length+DEMO.olderComments.length;
  for(const value of [JSON.stringify({...JSON.parse(kept),seed:'older'}),'{broken','null','{}'])
    assert.equal(demoBackend(tab({[key]:value})).comments().length,count,value.slice(0,20));
});

test('the demo works when the browser keeps nothing',async()=>{
  const blocked={getItem(){throw Error('blocked');},setItem(){throw Error('blocked');}};
  for(const storage of [null,blocked]){const backend=demoBackend(storage);await backend.apply(note);assert.equal(backend.comments().at(-1).text,note.text);}
});

test('the demo plays another tab and an agent once: a clash on one comment, a request to open a version on another',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const asked=[],backend=demoBackend(tab(),{onOpenVideo:request=>asked.push(request)}),find=start=>backend.comments().find(c=>c.text.startsWith(start));
  const {id,text}=find('Edit this comment'),edit={action:'update',id,text:'Mine',textWas:text},error=await backend.apply(edit).catch(e=>e);
  assert.equal(error.now,'Edit this comment and save it. Another tab wrote this line.');assert.equal(find('Edit this').text,error.now);
  await backend.apply({...edit,textWas:error.now});assert.equal(backend.comments().find(c=>c.id===id).text,'Mine');
  const reply=find('Type a reply');backend.typing(reply.id);backend.typing(reply.id);
  t.mock.timers.tick(599);
  assert.deepEqual(asked,[]);
  t.mock.timers.tick(101);
  assert.deepEqual(asked,[{videoId:DEMO.olderVideo.id}]);
});

test('a note never waits for an agent',async()=>{
  assert.equal(await demoBackend(tab()).agentConnected(),'demo');
});

test('the demo has a removed original passage ready for a restore request',async()=>{
  const {originalOmissions}=await import('../web/transcript-core.js');
  const backend=demoBackend(tab()),[video]=backend.videos(),transcript=await backend.transcript(video);
  const omitted=originalOmissions(transcript,video).flatMap(group=>group.words);
  assert.equal(omitted.map(word=>word.text).join(' '),'This sentence was removed.');
});

test('the demo has two playable versions and searches the video only once',async()=>{
  const {versionsOf}=await import('../web/versions.js');
  const backend=demoBackend(tab()),versions=versionsOf(backend.videos(),DEMO.video.id);
  assert.deepEqual(versions.map(v=>v.durationMs),[20000,18000]);
  assert.equal((await backend.searchVideos('Moving shapes')).length,1);
  const old=versions[1],media=await backend.media(old);
  assert.equal(media.url,'/demo/shapes-v1.mp4');
  assert.equal(readFileSync(new URL('../web'+media.url,import.meta.url)).subarray(4,8).toString(),'ftyp');
  assert.ok(backend.comments().some(c=>c.videoId===old.id&&c.status==='done'));
});
test('the demo page hears of a cut that was saved elsewhere, as the real one does',async()=>{
  const backend=demoBackend(tab()),video=backend.videos()[0],transcript=await backend.transcript(video),before=backend.wordsVersion(video),word=transcript.words[0];
  await backend.saveTranscript(video,{...transcript,draftEdits:[{id:'demo-cut',kind:'words',startMs:word.startMs,endMs:word.endMs,wordIds:[word.id],quote:word.text}]},{editsOnly:true});
  assert.notEqual(backend.wordsVersion(video),before);
});
