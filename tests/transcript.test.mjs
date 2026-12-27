import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeTranscript,activeWordIndex,wordSelection,searchLibrary,originalOmissions} from '../web/transcript-core.js';
import {zoomWaveformWindow} from '../web/waveform-core.js';
import {applyChange,checkVideo,describe,rebaseComments} from '../web/review-core.js';
import {normalizeDraftEdits,makeRemoval,removalBounds,skipRemoved,previewDuration,exportCut} from '../web/cut-core.js';
import {audioPeaks,waveformWindow,adjustBoundary} from '../web/waveform-core.js';

test('HappyScribe word objects preserve text and actual word timings',()=>{
  const data=[{words:[{text:' café',data_start:1.12,data_end:1.4,type:'word'},{text:'dashboard',data_start:1.5,data_end:2}]}];
  const t=normalizeTranscript(data,3000);assert.deepEqual(t.words.map(w=>[w.text,w.startMs,w.endMs]),[['café',1120,1400],['dashboard',1500,2000]]);
});
test('paragraph timestamps are never invented into word timings',()=>{
  assert.throws(()=>normalizeTranscript([{text:'two words',start:0,end:2,words:[]}],3000));
  assert.throws(()=>normalizeTranscript({text:'two words'},3000));
});
test('timings from another cut and duplicate word IDs are rejected',()=>{
  assert.throws(()=>normalizeTranscript([['word',1,6]],3000),/longer/);
  assert.throws(()=>normalizeTranscript({words:[{id:'W1',text:'a',startMs:0,endMs:100},{id:'W1',text:'b',startMs:200,endMs:300}]},1000),/unique/);
  assert.throws(()=>normalizeTranscript([['a',2,1]],3000),/invalid/);
});
test('word highlight stops in real gaps and at the exclusive end',()=>{
  const words=normalizeTranscript([['a',0,1],['b',2,3]],3000).words;
  assert.equal(activeWordIndex(words,500),0);assert.equal(activeWordIndex(words,1000),-1);assert.equal(activeWordIndex(words,2500),1);assert.equal(activeWordIndex(words,3000),-1);
});
test('backward phrase selection preserves first/last source word IDs',()=>{
  const words=normalizeTranscript({words:[{id:'W5',text:'keep',startMs:100,endMs:300},{id:'W9',text:'breaths',startMs:500,endMs:900}]},1000).words;
  assert.deepEqual(wordSelection(words,1,0),{startMs:100,endMs:900,quote:'keep breaths',firstWordId:'W5',lastWordId:'W9'});
});
test('text requests keep source anchors even when later keep ranges change',()=>{
  const video={id:'v1',durationMs:2000,fps:30,keepRanges:[[300,360]]},state={videos:[video],comments:[]};
  const c=applyChange(state,{action:'add',videoId:'v1',startMs:100,endMs:900,text:'Let the word finish',editRequest:{type:'extend_after',firstWordId:'W5',lastWordId:'W9',quote:'keep breaths'}});
  assert.equal(c.status,'open');assert.equal(c.editRequest.type,'extend_after');
  const anchors=structuredClone(describe(video,c).sourceSpans);video.keepRanges=[[900,960]];
  assert.deepEqual(describe(video,c).sourceSpans,anchors);assert.equal(state.comments.length,1);
});
test('arbitrary or malformed transcript actions are not saved',()=>{
  const state={videos:[{id:'v',durationMs:1000,fps:30,keepRanges:[[0,30]]}],comments:[]};
  assert.throws(()=>applyChange(state,{action:'add',videoId:'v',startMs:0,text:'x',editRequest:{type:'execute-code'}}));assert.equal(state.comments.length,0);
});
test('library search finds titles and spoken phrases with their playback time',()=>{
  const videos=[{id:'a',title:'Security episode',label:'Opening'},{id:'b',title:'Other',label:'Demo'}];
  const transcripts={a:{words:[{text:'There',startMs:100},{text:'was',startMs:200},{text:'a',startMs:300},{text:'backup.',startMs:400}]}};
  assert.equal(searchLibrary(videos,transcripts,'security')[0].id,'a');
  assert.equal(searchLibrary(videos,transcripts,'a backup')[0].atMs,300);
  assert.equal(searchLibrary(videos,transcripts,'missing').length,0);
});
test('preview removals merge overlaps, skip media and export original source frames',()=>{
  const edits=[{id:'a',startMs:200,endMs:800,wordIds:['b']},{id:'b',startMs:500,endMs:1000,wordIds:['c']}];
  assert.equal(previewDuration(2000,edits),1200);assert.equal(skipRemoved(600,edits),1000);assert.equal(skipRemoved(1000,edits),1000);
  const cut=exportCut({draftEdits:edits,revision:'r'},{id:'v',fps:30,durationMs:2000,keepRanges:[[300,360]]});
  assert.deepEqual(cut.keepRanges,[[300,306],[330,360]]);assert.equal(cut.durationMs,1200);
  assert.throws(()=>normalizeDraftEdits([{id:'x',startMs:0,endMs:3000,wordIds:[]}],2000));
});
test('shortening a pause preserves both adjacent words and breath margins',()=>{
  const t=normalizeTranscript([['before',0,.4],['after',1.5,2]],2000);
  const edit=makeRemoval(t,{kind:'pause',startMs:400,endMs:1500,quote:'pause'},2000,30);
  assert.deepEqual(edit.wordIds,[]);assert.ok(edit.startMs>=580);assert.ok(edit.endMs<=1320);
  assert.deepEqual(normalizeTranscript({...t,draftEdits:[edit]},2000).draftEdits[0].wordIds,[]);
});
test('comments follow retained source material after recuts and removed comments land at joins',()=>{
  const video={id:'v',fps:30,durationMs:4000,keepRanges:[[0,120]]},comments=[{videoId:'v',startMs:3000,endMs:3500},{videoId:'v',startMs:1200,endMs:1800}];
  rebaseComments(video,comments,[[0,30],[60,120]],3000);
  assert.equal(comments[0].startMs,2000);assert.equal(comments[0].endMs,2500);
  assert.equal(comments[1].startMs,1000);assert.equal(comments[1].endMs,null);
  assert.equal(comments[0].sourceSpans[0].sourceStartFrame,90);
});

test('waveform preserves channel peaks and uses the decoded audio clock',async()=>{
  const p=await audioPeaks([Float32Array.from([0,.5,0,0,-.8,0,0,0]),Float32Array.from([0,-.5,0,0,0,0,0,0])],1000,4);
  assert.equal(p.bucketMs,4);assert.equal(p.durationMs,8);assert.equal(p.peaks[0],.5);assert.ok(Math.abs(p.peaks[1]-.8)<.00001);
});
test('the bars of a long recording are measured in slices, so the page keeps answering between them (TOOLS-475)',async()=>{
  // A minute at 8 kHz with one loud sample every 10 seconds; each slice is followed by a pause that gives the page back.
  const rate=8000,samples=new Float32Array(60*rate);for(let s=0;s<60;s+=10)samples[s*rate+3]=.9;
  let pauses=0;
  const p=await audioPeaks([samples],rate,8,{pause:async()=>{pauses++;}});
  assert.ok(pauses>=3,`a minute of audio is measured in several slices: ${pauses}`);
  assert.equal(p.peaks.length,7500);
  assert.deepEqual([...p.peaks].flatMap((peak,i)=>peak?[i]:[]),[0,1250,2500,3750,5000,6250],'every loud sample is found');
});
test('waveform windows include both cut handles and stay inside the file',()=>{
  assert.deepEqual(waveformWindow(10000,1000,null,4000),{startMs:0,endMs:4000});
  const view=waveformWindow(10000,9000,{startMs:7000,endMs:9500},4000);
  assert.ok(view.startMs<=7000&&view.endMs>=9500&&view.endMs<=10000);
});
test('manual waveform boundaries keep a frame, preserve the chosen edge, and survive serialization',()=>{
  const range=adjustBoundary({startMs:500,endMs:1500},'start',1000,3000,30);
  assert.deepEqual(range,{startMs:1000,endMs:1500});
  assert.equal(adjustBoundary(range,'start',2500,3000,30).startMs,1467);
  const transcript=normalizeTranscript([['before',0,.4],['after',1.5,2]],3000);
  const manual=adjustBoundary({startMs:500,endMs:1500},'end',1433,3000,30);
  const edit=removalBounds(transcript,{...manual,kind:'pause',precise:true,quote:'gap'},3000,30);
  assert.equal(edit.startMs,500);assert.equal(edit.endMs,1433);
  assert.deepEqual(normalizeDraftEdits([{id:'manual',...edit}],3000)[0].wordIds,[]);
});

test('waveform zoom keeps the playhead fixed and clamps at recording bounds',()=>{
  const zoom=zoomWaveformWindow(10000,{startMs:0,endMs:10000},3000,-200);
  assert.ok(zoom.endMs-zoom.startMs<10000);assert.ok(Math.abs((3000-zoom.startMs)/(zoom.endMs-zoom.startMs)-.3)<.00001);
  const fit=zoomWaveformWindow(10000,zoom,3000,300);assert.deepEqual(fit,{startMs:0,endMs:10000});
  let min=zoom;for(let i=0;i<30;i++)min=zoomWaveformWindow(10000,min,3000,-300);assert.ok(Math.abs(min.endMs-min.startMs-250)<.001);
  assert.equal(zoomWaveformWindow(10000,{startMs:0,endMs:10000},0,-200).startMs,0);
  assert.equal(zoomWaveformWindow(10000,{startMs:0,endMs:10000},10000,-200).endMs,10000);
});
test('original transcript is preserved separately and finds speech already removed in Resolve',()=>{
  const video={id:'v',fps:30,durationMs:2000,keepRanges:[[300,360]]};
  const t=normalizeTranscript({words:[{id:'kept',text:'keep',startMs:100,endMs:400,sourceStartMs:10100,sourceEndMs:10400}],original:{durationMs:14000,sourceId:'raw',words:[{id:'before',text:'before',startMs:100,endMs:500},{id:'kept',text:'keep',startMs:10100,endMs:10400},{id:'after',text:'after',startMs:13000,endMs:13500}]}},2000);
  const omitted=originalOmissions(t,video);assert.equal(omitted.length,2);assert.equal(omitted[0].words[0].id,'before');assert.equal(omitted[0].atMs,0);assert.equal(omitted[1].words[0].id,'after');assert.equal(omitted[1].atMs,2000);
  assert.equal(normalizeTranscript(t,2000).original.words.length,3);
  assert.throws(()=>normalizeTranscript({...t,original:{...t.original,words:[{id:'other',text:'bad',startMs:0,endMs:10}]}},2000),/word IDs/);
});
test('source restore requests retain original-clock anchors beyond the reviewed video',()=>{
  const video={id:'v',fps:30,durationMs:2000,keepRanges:[[300,360]]},state={videos:[video],comments:[]};
  const c=applyChange(state,{action:'add',videoId:'v',startMs:2000,text:'Restore the ending',editRequest:{type:'restore',sourceStartMs:13000,sourceEndMs:13500,sourceDurationMs:14000,firstWordId:'after'}});
  assert.equal(c.sourceSpans[0].sourceStartFrame,390);assert.equal(c.sourceSpans[0].sourceEndFrame,405);assert.equal(describe(video,c).editRequest.type,'restore');
  assert.throws(()=>applyChange(state,{action:'add',videoId:'v',startMs:0,text:'Invalid',editRequest:{type:'restore',sourceStartMs:13000,sourceEndMs:15000,sourceDurationMs:14000}}),/restore range/);
});

test('a video registered with the hash of its file keeps it, and one without has none',()=>{
  // An interrupted upload (cut-to-review.py) finds its own registration again by this hash.
  const entry={id:'talk-v1',title:'talk',label:'talk · v1',fileName:'talk-v1.mp4',fps:30,durationMs:2000},hash='ab'.repeat(32);
  assert.equal(checkVideo({...entry,sha256:hash,addedBy:'ai'},[]).sha256,hash);
  assert.equal(checkVideo({...entry,sha256:hash.toUpperCase()},[]).sha256,hash);
  assert.equal(checkVideo(entry,[]).sha256,null);
  for(const bad of [hash.slice(1),hash+'0','sha256:'+hash,'',{},7])
    assert.throws(()=>checkVideo({...entry,sha256:bad},[]),/sha256 must be 64 hex digits/);
});

test('a joined cut keeps the cuts it took in for its Undo, checked like cuts, and the export leaves them out',()=>{
  const inner={id:'in',startMs:250,endMs:450,wordIds:['a'],quote:'one',kind:'words',commentId:'c1'};
  const [cut]=normalizeDraftEdits([{id:'cut',startMs:200,endMs:500,wordIds:['a'],takenIn:[inner]}],2000);
  assert.deepEqual(cut.takenIn,[inner]);
  for(const [at,kept] of [[2,2],[true,undefined],[-1,undefined],[5001,undefined],[1.5,undefined]])
    assert.equal(normalizeDraftEdits([{id:'cut',startMs:200,endMs:500,wordIds:['a'],takenIn:[{...inner,at}]}],2000)[0].takenIn[0].at,kept,`at ${at}`);
  assert.throws(()=>normalizeDraftEdits([{id:'cut',startMs:200,endMs:500,wordIds:['a'],takenIn:[{...inner,endMs:3000}]}],2000));
  assert.throws(()=>normalizeDraftEdits([{id:'cut',startMs:200,endMs:500,wordIds:['a'],takenIn:'x'}],2000));
  const out=exportCut({revision:'r',draftEdits:[cut]},{id:'v',durationMs:2000,fps:30});
  assert.equal('takenIn' in out.draftEdits[0],false);
});

test('original gaps do not rescan both transcripts for every cut',()=>{
  let reads=0;
  const words=Array.from({length:400},(_,i)=>({get id(){reads++;return i;},startMs:i*400,endMs:i*400+300}));
  const kept=words.filter((_,i)=>i%10);
  const keepRanges=Array.from({length:40},(_,i)=>[i*120+12,i*120+120]);
  const groups=originalOmissions({words:kept,original:{words,durationMs:160000}},{fps:30,keepRanges,durationMs:144000});
  assert.ok(reads<words.length*12,`read ${reads} word IDs for ${words.length} words`);
  assert.deepEqual(groups.map(g=>[g.words.map(w=>w.id),g.beforeWordId]),keepRanges.map((_,i)=>[[i*10],i*10+1]));
});

test('original gaps keep the first overlap and the first qualifying word in review order',()=>{
  const video={fps:30,keepRanges:[[90,120],[30,50],[45,60]],durationMs:2167};
  const original={durationMs:5000,words:[
    {startMs:4200,endMs:4300},{startMs:100,endMs:200},
    {id:'late',startMs:4200,endMs:4300},{id:'span',startMs:800,endMs:4300},
    {id:'edge',startMs:1000,endMs:2000},{id:'fallback',startMs:3100,endMs:3200},
    {id:'middle',startMs:2100,endMs:2200},{id:'early',startMs:0,endMs:900}
  ]};
  const words=[{id:'early',sourceStartMs:999.5},{id:'fallback'},{id:'edge',sourceStartMs:2500},{id:'missing'}];
  const groups=originalOmissions({words,original},video);
  assert.deepEqual(groups,[
    {id:'source-gap-0',sourceStartMs:0,sourceEndMs:1000,words:[original.words[1],original.words[3]],beforeWordId:'early',atMs:1000},
    {id:'source-gap-1',sourceStartMs:2000,sourceEndMs:3000,words:[original.words[6]],beforeWordId:'fallback',atMs:2167},
    {id:'source-gap-2',sourceStartMs:4000,sourceEndMs:5000,words:[original.words[2]],beforeWordId:'missing',atMs:1000}
  ]);
});
