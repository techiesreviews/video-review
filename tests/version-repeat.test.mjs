import test from 'node:test';
import assert from 'node:assert/strict';
import {applyRender} from '../web/review-core.js';
import {normalizeTranscript,storeTranscript} from '../web/transcript-core.js';

test('same words after a new render announcement leave opened-version cuts on the older version',()=>{
  const words=[{id:'W1',text:'Welcome',startMs:0,endMs:700}],cut={id:'old-cut',kind:'words',startMs:0,endMs:700,wordIds:['W1'],quote:'Welcome'};
  const video={id:'v',fps:30,durationMs:6000,keepRanges:[[0,180]],fingerprint:'sample-known',announced:'new-render'};
  const state={videos:[video],comments:[],transcripts:{v:normalizeTranscript({words,keepRanges:video.keepRanges,fps:30,draftEdits:[cut]},6000,30)}};
  storeTranscript(state,'v',{words,keepRanges:video.keepRanges,fps:30},{newFile:null});
  applyRender(state,'v',{},{newFile:true});
  assert.deepEqual(state.transcripts['v.v1'].draftEdits.map(c=>c.id),['old-cut']);
  assert.deepEqual(state.transcripts.v.draftEdits,[]);
});
