// Where reviews live. Two backends behind one interface:
//  - local:   the Python app (server.py) on this computer stores videos and comments in its data folder.
//  - browser: the hosted app keeps comments in this browser (IndexedDB) and plays videos straight from disk.
//             While an agent is connected, one tab relays comments and the agent's changes through the Worker.
import { applyChange, applyRender, checkVideo, checkLabels, describe, timecode, RULES } from './review-core.js';
import { normalizeTranscript, searchLibrary, storeTranscript } from './transcript-core.js';
import { envelopeFromBytes } from './cut-boundary.js';

async function api(route,body,signal){const r=await fetch(route,{...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{cache:'no-store'}),...(signal?{signal}:{})});const result=await r.json();if(!r.ok)throw Error(result.error||'Could not save.');return result;}
// The agent-status and open-video polls give up after three seconds, so a stalled server cannot hold them open. Comment refresh has no such deadline.
async function poll(route){const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),3000);try{return await api(route,undefined,controller.signal);}finally{clearTimeout(timer);}}
const sameView=(a,b)=>!!a&&!!b&&a.videoId===b.videoId&&a.playheadMs===b.playheadMs;

export async function openBackend(events){
  let probe;
  try{
    const r=await fetch('/api/local',{cache:'no-store'});
    // Static hosts have no local endpoint; the hosted Worker explicitly returns local:false.
    if(r.status===404)return browserBackend(events);
    if(!r.ok)throw Error('Local probe failed');
    probe=await r.json();
    if(typeof probe?.local!=='boolean')throw Error('Invalid local probe');
  }catch{
    const error=Error('Could not check the review library.');error.code='LOCAL_UNAVAILABLE';throw error;
  }
  return probe.local?localBackend(events):browserBackend(events);
}

function localBackend(events){
  let videos=[],comments=[],viewTimer=null;const urls=new Map();
  let latestView,viewVersion=0,viewReady=false,viewSending=false;
  async function sendView(){
    if(viewSending||!viewReady)return;
    viewSending=true;viewReady=false;const version=viewVersion,view=latestView;
    try{await api('/api/view',view);if(version===viewVersion)events.onViewStatus?.(true);}
    catch{if(version===viewVersion)events.onViewStatus?.(false);}
    finally{viewSending=false;if(viewReady)await sendView();}
  }
  return {
    mode:'local',
    async agentConnected(){try{const {connected}=await poll('/api/agent');return typeof connected==='boolean'?connected:null;}catch{return null;}},
    async load(){videos=await api('/api/videos');comments=(await api('/api/comments')).comments;},
    videos:()=>videos, comments:()=>comments,
    async apply(cmd){comments=(await api('/api/comments',cmd)).comments;return comments;},
    async refresh(){[videos,{comments}]=await Promise.all([api('/api/videos'),api('/api/comments')]);return comments;},
    // fileVersion changes when the file is replaced; while it is missing (mid-render) keep the last URL.
    async media(v){const current=videos.find(x=>x.id===v.id)||v;if(current.fileVersion||!urls.has(v.id))urls.set(v.id,`/media/${encodeURIComponent(v.id)}?v=${current.fileVersion||''}`);return {url:urls.get(v.id)};},
    setView(view){
      // A retry of the view that is already waiting or on its way changes nothing, so its slow success still counts as current.
      if((viewTimer||viewReady||viewSending)&&sameView(view,latestView))return;
      latestView=view;viewVersion++;viewReady=false;clearTimeout(viewTimer);viewTimer=setTimeout(()=>{viewTimer=null;viewReady=true;return sendView();},400);
    },
    async viewRequest(){return poll('/api/view-request');},
    async searchVideos(query){return api('/api/library/search?q='+encodeURIComponent(query));},
    async removedVideos(){return api('/api/library/removed');},
    async removeVideo(id){return api('/api/library',{action:'remove',videoId:id});},
    async restoreVideo(id){return api('/api/library',{action:'restore',videoId:id});},
    async addPath(path,title){const video=await api('/api/library',{action:'add',path,title});videos=await api('/api/videos');return video;},
    async transcript(v){return api('/api/transcript/'+encodeURIComponent(v.id));},
    // How loud the video is every 5 ms, measured once on this computer (loudness.py), for cutting words at real pauses.
    // Null when it cannot be measured (no ffmpeg, no sound): cuts then use the waveform's decode or the word times.
    async loudness(v){
      const current=videos.find(x=>x.id===v.id)||v;
      try{const r=await fetch(`/api/loudness/${encodeURIComponent(v.id)}?v=${encodeURIComponent(current.fileVersion||'')}`,{cache:'no-store'});return r.ok?envelopeFromBytes(new Uint8Array(await r.arrayBuffer())):null;}
      catch{return null;}
    },
    // editsOnly: only the preview cuts changed; the server refuses it when the saved words are no longer these.
    async saveTranscript(v,data,{editsOnly=false}={}){return api('/api/transcript/'+encodeURIComponent(v.id),{...normalizeTranscript(data,v.durationMs,v.fps),...(editsOnly?{editsOnly:true}:{})});},
  };
}

// IndexedDB: one key-value store for the review state, file handles and the session key.
const db=new Promise((resolve,reject)=>{const r=indexedDB.open('video-review',1);r.onupgradeneeded=()=>r.result.createObjectStore('kv');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
async function idb(mode,fn){const tx=(await db).transaction('kv',mode),store=tx.objectStore('kv');return new Promise((resolve,reject)=>{let result;const r=fn(store);r.onsuccess=()=>{result=r.result;};tx.oncomplete=()=>resolve(result);tx.onerror=()=>reject(tx.error||r.error);tx.onabort=()=>reject(tx.error||Error('Browser storage was interrupted.'));});}
const idbGet=key=>idb('readonly',s=>s.get(key)), idbSet=(key,value)=>idb('readwrite',s=>s.put(value,key)), idbDelete=key=>idb('readwrite',s=>s.delete(key));
const emptyReview=()=>({videos:[],comments:[],appliedOps:[]});
/**
 * Reads the saved review, lets edit change it and saves it, in one transaction. Another tab may have saved something this one
 * has not heard of yet, so a change never starts from this tab's own copy. When edit throws, nothing is saved.
 */
async function changeReview(edit){
  const tx=(await db).transaction('kv','readwrite'),store=tx.objectStore('kv');
  return new Promise((resolve,reject)=>{
    let review,result,refused;const read=store.get('state');
    read.onsuccess=()=>{try{review=read.result||emptyReview();result=edit(review);store.put(review,'state');}catch(error){refused=error;tx.abort();}};
    tx.oncomplete=()=>resolve({review,result});tx.onabort=()=>reject(refused||tx.error||Error('Browser storage was interrupted.'));
  });
}

async function sha256(data){const bytes=typeof data==='string'?new TextEncoder().encode(data):data;return [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(b=>b.toString(16).padStart(2,'0')).join('');}
/** sha256 over "<size>:" + the first and last MiB: identifies a file without reading all of it. */
export async function sampledFingerprint(file){const MiB=1<<20,head=await file.slice(0,MiB).arrayBuffer(),tail=file.size>MiB?await file.slice(Math.max(MiB,file.size-MiB)).arrayBuffer():new ArrayBuffer(0);return 'sample-sha256:'+await sha256(await new Blob([`${file.size}:`,head,tail]).arrayBuffer());}
function randomKey(){const bytes=crypto.getRandomValues(new Uint8Array(32));return btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');}

const mediaKey=video=>video.mediaRevision||'duration:'+video.durationMs;
async function checkMediaDuration(video,file){
  const actual=await new Promise((resolve,reject)=>{const probe=document.createElement('video'),url=URL.createObjectURL(file);let timer;
    const finish=(error,value)=>{clearTimeout(timer);probe.removeAttribute('src');probe.load();URL.revokeObjectURL(url);error?reject(error):resolve(value);};
    probe.preload='metadata';probe.onloadedmetadata=()=>finish(null,Math.round(probe.duration*1000));probe.onerror=()=>finish(Error('This browser cannot read that video. Choose an H.264 MP4.'));
    timer=setTimeout(()=>finish(Error('Could not read the video duration. Please choose the file again.')),20000);probe.src=url;
  });
  if(!Number.isFinite(actual)||Math.abs(actual-video.durationMs)>Math.max(60,1000/video.fps))throw Error(`That file is a different cut (${timecode(actual)}). This review needs ${timecode(video.durationMs)}. Choose the updated render; your comments are kept.`);
}

const canRememberFiles='showOpenFilePicker' in window;
export async function pickVideoFile(){
  if(canRememberFiles){const [handle]=await window.showOpenFilePicker({id:'video-review',types:[{description:'Video',accept:{'video/*':['.mp4','.mov','.m4v','.webm','.mkv']}}]});return {file:await handle.getFile(),handle};}
  return new Promise((resolve,reject)=>{const input=Object.assign(document.createElement('input'),{type:'file',accept:'video/*'});input.onchange=()=>input.files[0]?resolve({file:input.files[0],handle:null}):reject(new DOMException('No file chosen','AbortError'));input.oncancel=()=>reject(new DOMException('No file chosen','AbortError'));input.click();});
}

async function browserBackend(events){
  let state=(await idbGet('state'))||emptyReview();
  const files=new Map(),urls=new Map(),channel=new BroadcastChannel('video-review'),remoteRequests=new Map();let view={videoId:null,playheadMs:null};
  const contextState=()=>({videos:state.videos.map(v=>({...v,fileOpen:files.get(v.id)?.key===mediaKey(v)})),comments:state.comments,view});
  // The page holds on to its videos, e.g. in the prompt that asks for a file, so a change updates those same objects.
  async function change(edit){
    const {review,result}=await changeReview(edit);
    review.videos=review.videos.map(v=>{const held=state.videos.find(x=>x.id===v.id);return held?Object.assign(held,v):v;});
    state=review;channel.postMessage('changed');relay.share();return result;
  }
  // After a change in another tab the page may still ask for a file with its older copy of the video.
  const latest=v=>state.videos.find(x=>x.id===v.id)||v;
  channel.onmessage=async event=>{
    const msg=event.data;
    if(msg?.type==='relay-status'){if(!relay.owner){relay.status=msg.status;events.onAgentStatus?.(msg.status);}return;}
    if(msg?.type==='relay-status-request'){if(relay.owner)channel.postMessage({type:'relay-status',status:relay.status});return;}
    if(msg?.type==='relay-command'&&relay.owner){try{const value=msg.method==='connect'?await relay.connect():msg.method==='disconnect'?relay.disconnect():null;channel.postMessage({type:'relay-result',id:msg.id,value});}catch(error){channel.postMessage({type:'relay-result',id:msg.id,error:error.message});}return;}
    if(msg?.type==='relay-result'){const pending=remoteRequests.get(msg.id);if(pending){remoteRequests.delete(msg.id);clearTimeout(pending.timer);msg.error?pending.reject(Error(msg.error)):pending.resolve(msg.value);}return;}
    state=(await idbGet('state'))||state;relay.share();events.onExternalChange?.('tab');
  };

  function useFile(id,file){const video=state.videos.find(v=>v.id===id);files.set(id,{file,key:mediaKey(video)});URL.revokeObjectURL(urls.get(id));const url=URL.createObjectURL(file);urls.set(id,url);relay.share();return {url};}
  async function rememberFile(v,file,handle){
    let remembered=false;
    if(handle){try{await idbSet('handle:'+v.id,handle);remembered=true;}catch{}}
    // A private browser copy covers ordinary file inputs and small review proxies.
    // File bytes are outside review state/backups and never enter the MCP relay.
    if(!handle||file.size<=128*1024*1024){try{await idbSet('media:'+v.id,{file,key:mediaKey(v)});remembered=true;}catch{if(!remembered)events.onMediaNotice?.('Video opened, but browser storage is full. Your notes are saved; the video will need reopening after refresh.');}}
    return remembered;
  }

  // Applies a change the agent queued, exactly once even if it is delivered twice.
  async function applyAgentOp(op){
    try{
      const {action,videoId}=op.cmd;let again=false;
      let result=await change(saved=>{
        if(saved.appliedOps?.includes(op.id)){again=true;return {note:'Already applied'};}
        const find=id=>saved.videos.find(v=>v.id===id);
        saved.appliedOps=[...(saved.appliedOps||[]).slice(-99),op.id];
        if(action==='open-video'){const v=find(videoId);if(!v)throw Error(RULES.messages.unknownVideo);if(Object.keys(op.cmd.render||{}).length){applyRender(saved,v.id,op.cmd.render);v.mediaRevision=op.id;}return v;}
        if(action==='set-transcript'){const transcript=storeTranscript(saved,videoId,op.cmd.transcript);return {videoId,words:transcript.words.length,revision:transcript.revision};}
        if(action==='get-transcript')return {videoId,transcript:saved.transcripts?.[videoId]??null};
        if(action==='register-video'){const v=checkVideo(op.cmd.video,saved.videos);saved.videos.push(v);return {video:v,note:'The reviewer is asked to open the file to review it.'};}
        const c=applyChange(saved,op.cmd);return c?{comment:describe(find(c.videoId),c)}:{};
      });
      if(again)return {ok:true,result};
      if(action==='open-video'){const v=result;await events.onOpenVideo?.(op.cmd);const fileOpen=files.get(v.id)?.key===mediaKey(v);result={opened:v.label,at:op.cmd.atMs!=null?timecode(op.cmd.atMs):null,fileOpen,note:fileOpen?'Shown in the reviewer’s tab.':'The updated cut is ready; choose its file once to remember it for refresh.'};}
      events.onExternalChange?.('agent',op.cmd);
      return {ok:true,result};
    }catch(e){return {ok:false,error:e.message};}
  }

  // The relay: one tab per browser talks to this session's Durable Object over a WebSocket.
  const relay={ws:null,owner:false,status:{connected:false,agents:[],waiting:false},key:null,hash:null,pendingToken:null,timer:null,retry:1000,retryTimer:null,
    async start(){
      const getKey=async()=>{let key=await idbGet('session-key');if(!key){key=randomKey();await idbSet('session-key',key);}return key;};
      this.key=navigator.locks?await navigator.locks.request('video-review-session-key',getKey):await getKey();
      this.hash=await sha256('session:'+this.key);
      this.status={...this.status,reconnecting:true};events.onAgentStatus?.(this.status);channel.postMessage({type:'relay-status-request'});
      // Only one tab relays, so the agent's changes are applied once; the others follow through BroadcastChannel.
      const lead=()=>{this.owner=true;this.open();};
      if(navigator.locks)navigator.locks.request('video-review-relay',()=>new Promise(()=>lead()));else lead();
      const reconnect=()=>{if(this.owner&&(!this.ws||this.ws.readyState>=2)){clearTimeout(this.retryTimer);this.retry=1000;this.open();}};
      window.addEventListener('online',reconnect);document.addEventListener('visibilitychange',()=>{if(!document.hidden)reconnect();});
    },
    open(){
      const ws=new WebSocket(`${location.protocol==='https:'?'wss':'ws'}://${location.host}/api/tab/${this.hash}`);this.ws=ws;
      ws.onopen=()=>{this.retry=1000;ws.send(JSON.stringify({type:'hello',key:this.key}));};
      ws.onmessage=async e=>{const msg=JSON.parse(e.data);
        if(msg.type==='status'){this.status=msg;events.onAgentStatus?.(msg);channel.postMessage({type:'relay-status',status:msg});if(msg.connected)this.share(true);}
        else if(msg.type==='token'){this.pendingToken?.(msg.token);this.pendingToken=null;}
        else if(msg.type==='op'){const result=await applyAgentOp(msg.op);ws.send(JSON.stringify({type:'op-result',id:msg.op.id,...result}));this.share(true);}};
      ws.onclose=()=>{if(this.ws!==ws)return;this.ws=null;this.status={...this.status,reconnecting:true};events.onAgentStatus?.(this.status);channel.postMessage({type:'relay-status',status:this.status});this.retryTimer=setTimeout(()=>this.open(),this.retry);this.retry=Math.min(this.retry*2,30000);};
    },
    share(now){if(!this.status.connected||this.ws?.readyState!==1)return;clearTimeout(this.timer);const send=()=>this.ws?.readyState===1&&this.ws.send(JSON.stringify({type:'context',state:contextState()}));now?send():this.timer=setTimeout(send,150);},
    remote(method){return new Promise((resolve,reject)=>{const id=crypto.randomUUID(),timer=setTimeout(()=>{remoteRequests.delete(id);reject(Error('The review connection is restarting. Please try again shortly.'));},10000);remoteRequests.set(id,{resolve,reject,timer});channel.postMessage({type:'relay-command',method,id});});},
    async connect(){if(!this.owner)return this.remote('connect');if(this.ws?.readyState!==1)throw Error('Reconnecting to Video Review; please try again shortly.');const token=new Promise((resolve,reject)=>{this.pendingToken=resolve;setTimeout(()=>reject(Error('No answer from Video Review; try again.')),8000);});this.ws.send(JSON.stringify({type:'create-token'}));return token;},
    disconnect(){if(!this.owner)return this.remote('disconnect');this.ws?.readyState===1&&this.ws.send(JSON.stringify({type:'disconnect'}));},
  };

  return {
    mode:'browser',
    async load(){relay.start();},
    videos:()=>state.videos, comments:()=>state.comments,
    async apply(cmd){await change(saved=>applyChange(saved,{...cmd,author:RULES.pageAuthor}));return state.comments;},
    async refresh(){return state.comments;},
    async transcript(v){return state.transcripts?.[v.id]??null;},
    async saveTranscript(v,data,{editsOnly=false}={}){return change(saved=>storeTranscript(saved,v.id,data,{editsOnly}));},
    setView(next){view=next;relay.share();},
    /** The video to play: a URL once the file is open, or what the reviewer needs to do first. */
    async media(v){
      const handle=await idbGet('handle:'+v.id);
      const cached=await idbGet('media:'+v.id),old=files.get(v.id),key=mediaKey(v);let staleHandle=false;
      if(handle){try{if(await handle.queryPermission({mode:'read'})==='granted'){
        const file=await handle.getFile(),previous=old?.file||cached?.file;
        const same=previous&&file.size===previous.size&&file.lastModified===previous.lastModified;
        if((!old||old.key===key)&&(!cached||cached.key===key)||!same){
          if(same&&old?.key===key&&urls.has(v.id))return {url:urls.get(v.id)};
          await checkMediaDuration(v,file);await rememberFile(v,file,handle);return useFile(v.id,file);
        }else staleHandle=true;
      }}catch{staleHandle=true;}}
      if(old?.key===key&&urls.has(v.id))return {url:urls.get(v.id)};
      if(cached?.key===key&&cached.file instanceof Blob)return useFile(v.id,cached.file);
      if(handle&&!staleHandle)return {needsPermission:true,newRender:!!v.mediaRevision,fileName:v.fileName,grant:async()=>{if(await handle.requestPermission({mode:'read'})!=='granted')throw Error('Permission was not given.');const file=await handle.getFile();v=latest(v);await checkMediaDuration(v,file);await rememberFile(v,file,handle);return useFile(v.id,file);}};
      return {needsFile:true,newRender:!!v.mediaRevision,fileName:v.fileName};
    },
    /** Opens the file for an existing version (an agent's new cut, or after the browser forgot it). */
    async attach(v,file,handle){
      v=latest(v);await checkMediaDuration(v,file);const remembered=await rememberFile(v,file,handle);
      const details={fileSize:file.size,fingerprint:await sampledFingerprint(file),fileName:file.name};
      Object.assign(v,details);await change(saved=>{const video=saved.videos.find(x=>x.id===v.id);if(video)Object.assign(video,details);});
      return {...useFile(v.id,file),remembered};
    },
    async addVideo({file,handle,title,fps,durationMs}){
      const id=(title.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,60)||'video')+'-'+randomKey().slice(0,5).toLowerCase().replace(/[^a-z0-9]/g,'x');
      const entry={id,title,label:`${title} · ${file.name}`,fps,durationMs,fileName:file.name,fileSize:file.size,fingerprint:await sampledFingerprint(file)};
      const v=await change(saved=>{const video=checkVideo(entry,saved.videos);saved.videos.push(video);return video;}),mediaRemembered=await rememberFile(v,file,handle);useFile(id,file);return {...v,mediaRemembered};
    },
    /** Keeps the duration the browser measured, e.g. after the file was re-rendered. */
    async updateVideo(id,changes){await change(saved=>{const v=saved.videos.find(x=>x.id===id);if(v)Object.assign(v,changes);});},
    async searchVideos(query){return searchLibrary(state.videos,state.transcripts||{},query);},
    async removedVideos(){return (state.archivedVideos||[]).map(x=>x.video);},
    async removeVideo(id){await change(saved=>{const video=saved.videos.find(v=>v.id===id);if(!video)throw Error('Unknown video');(saved.archivedVideos||(saved.archivedVideos=[])).push({video,comments:saved.comments.filter(c=>c.videoId===id),transcript:saved.transcripts?.[id]});saved.videos=saved.videos.filter(v=>v.id!==id);saved.comments=saved.comments.filter(c=>c.videoId!==id);if(saved.transcripts)delete saved.transcripts[id];});},
    async restoreVideo(id){await change(saved=>{const archive=saved.archivedVideos?.find(v=>v.video.id===id);if(!archive)throw Error('No archived video found');if(!saved.videos.some(v=>v.id===id))saved.videos.push(archive.video);for(const c of archive.comments)if(!saved.comments.some(x=>x.id===c.id))saved.comments.push(c);if(archive.transcript)(saved.transcripts||(saved.transcripts={}))[id]=archive.transcript;saved.archivedVideos=saved.archivedVideos.filter(v=>v.video.id!==id);});},
    async importState(data){
      if(!Array.isArray(data?.videos)||!Array.isArray(data?.comments))throw Error('That file is not a Video Review backup.');
      // Checked before anything is added: labels the list cannot show would break it on every visit. Older comments have none.
      const archives=data.archivedVideos||[];
      for(const c of [...data.comments,...archives.flatMap(archive=>archive?.comments??[])])if(c?.labels!=null)checkLabels(c.labels);
      await change(saved=>{
        for(const v of data.videos)if(!saved.videos.some(x=>x.id===v.id))saved.videos.push(v);
        for(const c of data.comments)if(!saved.comments.some(x=>x.id===c.id))saved.comments.push(c);
        for(const [id,transcript] of Object.entries(data.transcripts||{})){const v=saved.videos.find(v=>v.id===id);if(v)(saved.transcripts||(saved.transcripts={}))[id]=normalizeTranscript(transcript,v.durationMs);}
        for(const archive of archives)if(archive?.video?.id&&!saved.videos.some(v=>v.id===archive.video.id)&&!(saved.archivedVideos||[]).some(v=>v.video.id===archive.video.id))(saved.archivedVideos||(saved.archivedVideos=[])).push(archive);
      });
    },
    backup:()=>({schemaVersion:2,exportedAt:new Date().toISOString(),videos:state.videos,comments:state.comments,transcripts:state.transcripts||{},archivedVideos:state.archivedVideos||[]}),
    agent:relay,
    async agentConnected(){return !!relay.status.connected&&(relay.status.agents||[]).length>0;},
  };
}
