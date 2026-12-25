// Preview cuts are never lost or silently replaced: a save is applied to the newest cuts, and words sent again leave
// them. The cases are shared with tests/test_transcript_cuts.py, which holds the local app to the same answers.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {storeTranscript} from '../web/transcript-core.js';
import {applyRender} from '../web/versions.js';
import {RULES} from '../web/review-core.js';

const cases=JSON.parse(await readFile(new URL('fixtures/cut-merge-cases.json',import.meta.url),'utf8'));
const words=[0,1,2,3].map(i=>({id:'W'+i,text:'word'+i,startMs:i*1000+50,endMs:i*1000+850}));
const cut=([id,startMs,endMs,wordIds,takenIn])=>({id,startMs,endMs,wordIds,quote:id,kind:'words',commentId:null,...(takenIn?{takenIn:takenIn.map(cut)}:{})});
const cuts=list=>list?.map(cut),ids=t=>t.draftEdits.map(e=>e.id);
/** A review whose video holds these cuts. */
function review(now){
  const state={videos:[{id:'v',fps:25,durationMs:4000,keepRanges:[[0,100]]}],comments:[],transcripts:{}};
  storeTranscript(state,'v',{words,revision:'r1',draftEdits:cuts(now)});return state;
}

for(const {name,was,mine,now,saved} of cases.merge)test('two places save cuts: '+name,()=>{
  const state=review(now),save=()=>storeTranscript(state,'v',{words,draftEdits:cuts(mine),...(was?{draftEditsWas:cuts(was)}:{})},{editsOnly:true});
  if(saved)assert.deepEqual(ids(save()),saved);
  else{const before=structuredClone(state);assert.throws(save,{message:RULES.messages.cutsChanged});assert.deepEqual(state,before,'the saved cuts stay');}
  if(saved)assert.deepEqual(ids(state.transcripts.v),saved);
});

const sent=({draftEdits,draftEditsWas,text,ids='W',...rest})=>({words:words.map((w,i)=>({...w,id:ids+i,text:text??w.text})),revision:'r2',...rest,
  ...(draftEdits?{draftEdits:cuts(draftEdits)}:{}),...(draftEditsWas?{draftEditsWas:cuts(draftEditsWas)}:{})});
for(const {name,now=[['a',0,900,['W0']]],send,saved,refused,words:held} of cases.resend)test('an agent sends words again: '+name,()=>{
  const state=review(now),save=()=>storeTranscript(state,'v',sent(send));
  if(refused){assert.throws(save,{message:RULES.messages[refused]});assert.deepEqual(ids(state.transcripts.v),now.map(([id])=>id));return;}
  assert.deepEqual(ids(save()),saved);assert.equal(state.transcripts.v.revision,'r2');
  if(held)assert.deepEqual(state.transcripts.v.draftEdits[0].wordIds,held);
});

test('words sent while nobody can tell whether the file changed keep the cuts on screen, and a new render starts without them',()=>{
  for(const send of [{},{text:'Corrected'}]){
    const state=review([['a',0,900,['W0']]]);state.videos[0].fingerprint='known';
    storeTranscript(state,'v',sent(send),{newFile:null});
    assert.deepEqual(ids(state.transcripts.v),['a']);
    applyRender(state,'v',{},{newFile:true});
    assert.deepEqual(ids(state.transcripts['v.v1']),['a'],'the reviewed version has its cuts');
    assert.deepEqual(ids(state.transcripts.v),[],'the words sent for the new render come without cuts');
  }
});
test('a cut made after such words is never lost when a render that does not fit them comes in',()=>{
  const state=review([['a',0,900,['W0']]]);state.videos[0].fingerprint='known';
  storeTranscript(state,'v',sent({text:'Corrected'}),{newFile:null});
  const now=state.transcripts.v;
  storeTranscript(state,'v',{...now,draftEdits:[...now.draftEdits,cut(['c',3000,3900,['W3']])],draftEditsWas:now.draftEdits},{editsOnly:true});
  applyRender(state,'v',{durationMs:2000,keepRanges:[[0,50]]},{newFile:true});
  assert.deepEqual(ids(state.transcripts['v.v1']),['a','c']);
});
for(const {name,send,saved} of cases.carried)test('the first words of a render that still shows the earlier cuts: '+name,()=>{
  const state=review([['a',0,900,['W0']]]);state.videos[0].fingerprint='known';applyRender(state,'v',{},{newFile:true});
  assert.deepEqual(ids(storeTranscript(state,'v',sent({text:'Its own',...send}))),saved);assert.deepEqual(ids(state.transcripts['v.v1']),['a']);
});
test('a save of cuts that was started on the version before does not land on a render with the same words',()=>{
  const state=review([['a',0,900,['W0']]]);state.videos[0].fingerprint='known';const old=state.transcripts.v;
  applyRender(state,'v',{},{newFile:true});const before=structuredClone(state),undo={...old,draftEdits:[],draftEditsWas:old.draftEdits,onVersion:1};
  assert.throws(()=>storeTranscript(state,'v',undo,{editsOnly:true}),{message:RULES.messages.transcriptChanged});assert.deepEqual(state,before);
  assert.deepEqual(ids(storeTranscript(state,'v.v1',undo,{editsOnly:true})),[],'the older version itself can still change');
  const {onVersion,...unsaid}=undo;assert.throws(()=>storeTranscript(state,'v',unsaid,{editsOnly:true}),{message:RULES.messages.oldPage},'a page from before versions were sent');
  assert.deepEqual(ids(storeTranscript(state,'v.v1',{...unsaid,draftEditsWas:[]},{editsOnly:true})),[],'on a first version it can still save');
  const saved=storeTranscript(state,'v',{...undo,onVersion:2},{editsOnly:true});assert.deepEqual(ids(saved),[]);assert.equal('onVersion' in saved,false);
});
test('after such words, a render of the same length gets the cut made since, and the earlier one stays with its version',()=>{
  const state=review([['a',0,900,['W0']]]);state.videos[0].fingerprint='known';
  storeTranscript(state,'v',sent({text:'Corrected'}),{newFile:null});const now=state.transcripts.v;
  storeTranscript(state,'v',{...now,draftEdits:[...now.draftEdits,cut(['c',3000,3900,['W3']])],draftEditsWas:now.draftEdits},{editsOnly:true});
  applyRender(state,'v',{},{newFile:true});
  assert.deepEqual([ids(state.transcripts.v),ids(state.transcripts['v.v1'])],[['c'],['a']]);
});
test('a kept cut the reviewer shortens after such words goes to a render of the same length as it is now',()=>{
  const state=review([['a',0,2900,['W0','W1','W2']]]);state.videos[0].fingerprint='known';
  storeTranscript(state,'v',sent({text:'Corrected'}),{newFile:null});const now=state.transcripts.v;
  storeTranscript(state,'v',{...now,draftEdits:[cut(['a',0,1900,['W0','W1']])],draftEditsWas:now.draftEdits},{editsOnly:true});
  // Words sent once more, with other ids, change nothing about whose cut it is.
  storeTranscript(state,'v',sent({text:'Corrected',ids:'N'}),{newFile:null});
  applyRender(state,'v',{},{newFile:true});
  assert.deepEqual(state.transcripts.v.draftEdits.map(e=>[e.id,e.endMs,e.wordIds]),[['a',1900,['N0','N1']]]);
  assert.deepEqual(state.transcripts['v.v1'].draftEdits.map(e=>[e.id,e.endMs]),[['a',2900]]);
});
test('the first words of a render that kept the length leave the old cuts with the version before it, and keep newer ones',()=>{
  const state=review([['a',0,900,['W0']]]);state.videos[0].fingerprint='known';
  applyRender(state,'v',{},{newFile:true});assert.deepEqual(ids(state.transcripts.v),['a'],'the same cut keeps its words and cuts');
  const now=state.transcripts.v;
  storeTranscript(state,'v',{...now,onVersion:2,draftEdits:[...now.draftEdits,cut(['c',3000,3900,['W3']])],draftEditsWas:now.draftEdits},{editsOnly:true});
  storeTranscript(state,'v',sent({text:'Its own'}));
  assert.deepEqual([ids(state.transcripts.v),ids(state.transcripts['v.v1'])],[['c'],['a']]);
  storeTranscript(state,'v',sent({text:'Corrected'}));assert.deepEqual(ids(state.transcripts.v),['c']);
});
test('a corrected word later keeps the cuts that came along with the same words',()=>{
  const state=review([['a',0,900,['W0']]]);state.videos[0].fingerprint='known';
  applyRender(state,'v',{},{newFile:true});
  storeTranscript(state,'v',sent({}));storeTranscript(state,'v',sent({text:'Corrected'}));
  assert.deepEqual(ids(state.transcripts.v),['a']);
});
