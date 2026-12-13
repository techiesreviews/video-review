import assert from 'node:assert/strict';
import {test} from 'node:test';
import {announceRender} from '../web/review-core.js';
import {storeTranscript} from '../web/transcript-core.js';
test('same-length waiting renders preserve each distinct payload and repeats are idempotent',()=>{
 const words=text=>({fps:30,words:[{id:'W',text,startMs:100,endMs:700}],cuts:[],keepRanges:[[0,240]]});
 const state={videos:[{id:'v',durationMs:8000,fps:30,keepRanges:[[0,240]],fingerprint:'known-first'}],comments:[],transcripts:{v:words('First')}};
 announceRender(state,state.videos[0],'second');storeTranscript(state,'v',words('Second'),{newFile:null});
 announceRender(state,state.videos[0],'third');storeTranscript(state,'v',words('Third'),{newFile:null});
 assert.equal(state.transcripts['v.v1']?.words[0].text,'First');assert.equal(state.transcripts.v.words[0].text,'Second');assert.equal(state.videos[0].incoming.transcript.words[0].text,'Third');
 const before=JSON.stringify(state);storeTranscript(state,'v',words('Third'),{newFile:null});assert.equal(JSON.stringify(state),before);
});
