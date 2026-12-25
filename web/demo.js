import {DEMO} from './demo-data.js';
import {RULES,applyChange,checkVideo} from './review-core.js';
import {newestVideos,versionNumber} from './versions.js';
import {searchLibrary,storeTranscript} from './transcript-core.js';

// The address decides: with ?demo the page never opens the real library or the link to agents (docs/adr/0010-the-demo.md).
export const inDemo=new URLSearchParams(globalThis.location?.search).has('demo');
/** Where the page keeps its settings. The demo's last as long as its tab and never reach the real ones. The tab's sessionStorage also keeps the words typed in the real app (keptDrafts in drafts.js); starting the demo again leaves those. */
export const pageStorage=()=>inDemo?sessionStorage:localStorage;

const KEY='techies-review-demo',SEED=JSON.stringify(DEMO);

/** The demo as it is in demo-data.js. Comments go through the same rules as real ones. */
function freshState(){
  const state={videos:[],comments:[],transcripts:{},elsewhere:{},asks:{}};
  for(const [video,transcript,comments] of [[DEMO.video,DEMO.transcript,DEMO.comments],[DEMO.olderVideo,DEMO.olderTranscript,DEMO.olderComments]]){
    const entry=checkVideo(video,state.videos);
    if(video.versionOf)Object.assign(entry,{versionOf:video.versionOf,version:video.version});
    state.videos.push(entry);storeTranscript(state,entry.id,transcript);
    for(const {replies=[],elsewhere,asks,...comment} of comments){
      const {id}=applyChange(state,{action:'add',videoId:entry.id,...comment});
      if(elsewhere)state.elsewhere[id]=elsewhere;
      if(asks)state.asks[id]=asks;
      for(const reply of replies)applyChange(state,{action:'reply',id,...reply});
    }
  }
  return state;
}
/** What this tab kept, unless the demo has changed since: then everyone sees the new one. */
function keptState(storage){
  try{const kept=JSON.parse(storage.getItem(KEY));return kept.seed===SEED?kept.state:null;}catch{return null;}
}

/** The same interface as the backends in backend.js, for one made-up video. storage may be null: then nothing is kept.
 * Two things only show with another tab or an agent, so the demo plays their part once: see elsewhere and asks in demo-data.js. */
export function demoBackend(storage,{onOpenVideo}={}){
  const state=keptState(storage)??freshState();
  const save=()=>{try{storage.setItem(KEY,JSON.stringify({seed:SEED,state}));}catch{}}; // blocked storage: the demo starts fresh next time
  return {
    mode:'demo',
    async agentConnected(){return 'demo';}, // a note here waits for no agent
    async load(){},
    videos:()=>state.videos,
    comments:()=>state.comments,
    async refresh(){return state.comments;},
    typing(id){const videoId=state.asks[id];if(!videoId)return;delete state.asks[id];save();setTimeout(()=>onOpenVideo?.({videoId}),600);},
    async apply(cmd){
      const text=cmd.action==='update'&&'text' in cmd&&state.elsewhere[cmd.id];
      if(text){delete state.elsewhere[cmd.id];applyChange(state,{action:'update',id:cmd.id,text});save();}
      applyChange(state,{...cmd,author:RULES.pageAuthor});save();return state.comments;
    },
    wordsVersion(v){const saved=state.transcripts[v.id];return saved?.words?JSON.stringify(saved):null;},
    async transcript(v){const saved=state.transcripts[v.id];return saved?{...saved,onVersion:versionNumber(state.videos,v)}:null;},
    async saveTranscript(v,data,options){const transcript=storeTranscript(state,v.id,data,options);save();return transcript;},
    async searchVideos(query){return searchLibrary(newestVideos(state.videos),state.transcripts,query);},
    async media(v){return {url:v.versionOf?DEMO.olderVideo.url:DEMO.video.url};},
    setView(){},
  };
}
