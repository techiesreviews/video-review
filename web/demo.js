import {DEMO} from './demo-data.js';
import {RULES,applyChange,checkVideo} from './review-core.js';
import {searchLibrary,storeTranscript} from './transcript-core.js';

// The address decides: with ?demo the page never opens the real library or the link to agents (docs/adr/0010-the-demo.md).
export const inDemo=new URLSearchParams(globalThis.location?.search).has('demo');
/** Where the page keeps its settings. The demo's last as long as its tab and never reach the real ones. Only the demo uses sessionStorage, so starting again empties all of it. */
export const pageStorage=()=>inDemo?sessionStorage:localStorage;

const KEY='techies-review-demo',SEED=JSON.stringify(DEMO);

/** The demo as it is in demo-data.js. Comments go through the same rules as real ones. */
function freshState(){
  const state={videos:[],comments:[],transcripts:{}};
  state.videos.push(checkVideo(DEMO.video,[]));
  storeTranscript(state,DEMO.video.id,DEMO.transcript);
  for(const {replies=[],...comment} of DEMO.comments){
    const {id}=applyChange(state,{action:'add',videoId:DEMO.video.id,...comment});
    for(const reply of replies)applyChange(state,{action:'reply',id,...reply});
  }
  return state;
}
/** What this tab kept, unless the demo has changed since: then everyone sees the new one. */
function keptState(storage){
  try{const kept=JSON.parse(storage.getItem(KEY));return kept.seed===SEED?kept.state:null;}catch{return null;}
}

/** The same interface as the backends in backend.js, for one made-up video. storage may be null: then nothing is kept. */
export function demoBackend(storage){
  const state=keptState(storage)??freshState();
  const save=()=>{try{storage.setItem(KEY,JSON.stringify({seed:SEED,state}));}catch{}}; // blocked storage: the demo starts fresh next time
  return {
    mode:'demo',
    async agentConnected(){return 'demo';}, // a note here waits for no agent
    async load(){},
    videos:()=>state.videos,
    comments:()=>state.comments,
    async refresh(){return state.comments;},
    async apply(cmd){applyChange(state,{...cmd,author:RULES.pageAuthor});save();return state.comments;},
    async transcript(v){return state.transcripts[v.id]??null;},
    async saveTranscript(v,data,options){const transcript=storeTranscript(state,v.id,data,options);save();return transcript;},
    async searchVideos(query){return searchLibrary(state.videos,state.transcripts,query);},
    async media(){return {url:DEMO.video.url};},
    setView(){},
  };
}
