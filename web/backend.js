// Where reviews live. Two backends behind one interface:
//  - local:   the Python app (server.py) on this computer stores videos and comments in its data folder.
//  - browser: the hosted app keeps comments in this browser (IndexedDB) and plays videos straight from disk.
//             While an agent is connected, one tab relays comments and the agent's changes through the Worker.
import { applyChange, checkVideo, checkLabels, describe, parseTime, timecode, RULES } from './review-core.js';
import { announceRender, applyRender, lengthMargin, newestVideos, versionNumber, versionsOf } from './versions.js';
import { landedCuts, normalizeTranscript, sameWords, searchLibrary, storeTranscript } from './transcript-core.js';
import { commentLanded, NOT_LOADED_TEXT, NOT_SAVED_TEXT, retryError, UNSURE_TEXT } from './save-answer.js';
import { envelopeFromBytes } from './cut-boundary.js';
import { fileSha256, readInTime } from './sha256.js';
import {createFileIdentityCache} from './file-identity.js';
import {createHelperClient, DEFAULT_HELPER_URL, SIX_DIRS} from './suite/video-folder.js';

export function setVideoSource(video,url){
  if(url.startsWith(DEFAULT_HELPER_URL+'/api/videos/'))video.crossOrigin='anonymous';
  else video.removeAttribute('crossorigin');
  video.src=url;
}

// Keep paths and stream URLs out of saved reviews. A replaced file gets its own review.
export async function discoverRenders(client,videoId){
  if(!videoId)return [];
  try{
    const {items}=await client.listMedia(videoId);
    return await Promise.all(items.filter(({relPath})=>
      [SIX_DIRS.edit,SIX_DIRS.final].some(dir=>relPath.startsWith(dir+'/'))
    ).map(async item=>{
      const {relPath,name,size,mtimeMs}=item;
      const id='studio-'+await sha256(JSON.stringify([videoId,relPath,size,mtimeMs]));
      return {id,videoId,item,title:name,label:'Studio Helper · '+relPath.split('/')[0],
        url:client.mediaStreamUrl(videoId,relPath)};
    }));
  }catch{return [];}
}

export async function readRenderTranscript(client,{videoId,item}){
  if(!item.transcriptRel)return null;
  try{return JSON.parse(await client.readSubfile(videoId,item.transcriptRel));}
  catch{return null;}
}

export function saveRender(saved,render,{durationMs,fps},transcript){
  const {id,title,label,item}=render;
  if(!saved.videos.some(v=>v.id===id)){
    const video=checkVideo({id,title,label,durationMs,fps:fps||30,fileName:item.name,fileSize:item.size},saved.videos);
    saved.videos.push(video);
  }
  if(transcript&&!saved.transcripts?.[id]){
    try{storeTranscript(saved,id,transcript);}
    catch{ /* An incompatible sidecar must not block playback. */ }
  }
}

async function api(route,body,signal){
  let r,result;
  try{
    r=await fetch(route,{...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{cache:'no-store'}),...(signal?{signal}:{})});
    result=await r.json();
  }catch(error){
    if(signal?.aborted)throw error;
    // No answer, or one the app did not write. A change may have been saved all the same.
    throw body?retryError(UNSURE_TEXT,{unsure:true,cause:error}):retryError(NOT_LOADED_TEXT,{cause:error});
  }
  if(!r.ok)throw Object.assign(Error(result?.error||'Could not save.'),typeof result?.now==='string'?{now:result.now}:{});
  return result;
}
/** Sends a change. When its answer is lost, the same route is read again: landed(now) says whether the change is there
 *  (then that stands in for the answer), null when it cannot tell. When reading fails too, the error stays unsure. */
async function change(route,body,landed){
  try{return await api(route,body);}
  catch(error){
    if(!error.unsure)throw error;
    let now;
    try{now=await api(route);}catch{throw error;}
    const there=landed(now);
    if(there)return now;
    throw there===null?error:retryError(NOT_SAVED_TEXT,{cause:error});
  }
}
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
  // Each save advances the affected list past every read already in flight.
  let sequence=0,videoVersion=0,commentVersion=0;
  async function refresh(){
    const read=++sequence;
    const [library,review]=await Promise.all([api('/api/videos'),api('/api/comments')]);
    if(read>videoVersion){videos=library;videoVersion=read;}
    if(read>commentVersion){comments=review.comments;commentVersion=read;}
    return comments;
  }
  async function changeLibrary(cmd){
    const result=await api('/api/library',cmd);
    videoVersion=commentVersion=++sequence;
    return result;
  }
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
    load:refresh,
    videos:()=>videos, comments:()=>comments,
    async apply(cmd){
      ({comments}=await change('/api/comments',cmd,now=>commentLanded(cmd,now.comments)));
      commentVersion=++sequence;
      return comments;
    },
    refresh,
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
    async removeVideo(id){return changeLibrary({action:'remove',videoId:id});},
    async restoreVideo(id){return changeLibrary({action:'restore',videoId:id});},
    async addPath(path,title){const video=await changeLibrary({action:'add',path,title});await refresh();return video;},
    /** Changes when a video's words, preview cuts or version change, also from another tab or an agent. */
    wordsVersion(v){const now=videos.find(x=>x.id===v.id);return now?.wordsVersion?`${versionNumber(videos,now)} ${now.wordsVersion}`:null;},
    async transcript(v){return api('/api/transcript/'+encodeURIComponent(v.id));},
    // How loud the video is every 5 ms, measured once on this computer (loudness.py), for cutting words at real pauses.
    // Null when it cannot be measured (no ffmpeg, no sound): cuts then use the waveform's decode or the word times.
    async loudness(v){
      const current=videos.find(x=>x.id===v.id)||v;
      try{const r=await fetch(`/api/loudness/${encodeURIComponent(v.id)}?v=${encodeURIComponent(current.fileVersion||'')}`,{cache:'no-store'});return r.ok?envelopeFromBytes(new Uint8Array(await r.arrayBuffer())):null;}
      catch{return null;}
    },
    // editsOnly: only the preview cuts changed; the server refuses it when the saved words are no longer these, and
    // applies it to the newest cuts (draftEditsWas is the list the save started from, onVersion the version).
    // It stays the last key: a private tunnel can let only such saves through by how the body ends (TOOLS-629).
    async saveTranscript(v,data,{editsOnly=false}={}){
      const route='/api/transcript/'+encodeURIComponent(v.id),{draftEdits,...words}=normalizeTranscript(data,v.durationMs,v.fps);
      // Words that come without cuts leave the saved ones alone.
      const sent={...words,...(data.draftEdits==null?{}:{draftEdits}),...(data.draftEditsWas==null?{}:{draftEditsWas:data.draftEditsWas}),...(data.onVersion==null?{}:{onVersion:data.onVersion})};
      if(!editsOnly)return api(route,sent);
      return change(route,{...sent,editsOnly:true},saved=>{
        let now=null;
        // Saved words that do not fit this video's length belong to another render.
        try{now=saved&&normalizeTranscript(saved,v.durationMs,v.fps);}catch(cause){throw Error(RULES.messages.transcriptChanged,{cause});}
        if(!now||!sameWords(now,sent))throw Error(RULES.messages.transcriptChanged);
        return landedCuts(data,now,v);
      });
    },
  };
}

// IndexedDB: one key-value store for the review state, file handles and the session key.
// Opened when it is first needed: the demo, or a page with the local app, never makes it.
let db;const openDb=()=>db??=new Promise((resolve,reject)=>{const r=indexedDB.open('video-review',1);r.onupgradeneeded=()=>r.result.createObjectStore('kv');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
async function idb(mode,fn){const tx=(await openDb()).transaction('kv',mode),store=tx.objectStore('kv');return new Promise((resolve,reject)=>{let result;const r=fn(store);r.onsuccess=()=>{result=r.result;};tx.oncomplete=()=>resolve(result);tx.onerror=()=>reject(tx.error||r.error);tx.onabort=()=>reject(tx.error||Error('Browser storage was interrupted.'));});}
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
    read.onsuccess=()=>{try{review=read.result||emptyReview();result=edit(review,store);store.put(review,'state');}catch(error){refused=error;tx.abort();}};
    tx.oncomplete=()=>resolve({review,result});tx.onabort=()=>reject(refused||tx.error||Error('Browser storage was interrupted.'));
  });
}

async function sha256(data){const bytes=typeof data==='string'?new TextEncoder().encode(data):data;return [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(b=>b.toString(16).padStart(2,'0')).join('');}
/** sha256 over "<size>:" + the first and last MiB: identifies a file without reading all of it. */
export async function sampledFingerprint(file){const MiB=1<<20,head=await readInTime(file.slice(0,MiB).arrayBuffer()),tail=file.size>MiB?await readInTime(file.slice(Math.max(MiB,file.size-MiB)).arrayBuffer()):new ArrayBuffer(0);return 'sample-sha256:'+await sha256(await new Blob([`${file.size}:`,head,tail]).arrayBuffer());}
function randomKey(){const bytes=crypto.getRandomValues(new Uint8Array(32));return btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');}

const mediaKey=video=>video.mediaRevision||'duration:'+video.durationMs;
/** How long a file plays, in ms. */
function measuredLength(file){
  return new Promise((resolve,reject)=>{const probe=document.createElement('video'),url=URL.createObjectURL(file);let timer;
    const finish=(error,value)=>{clearTimeout(timer);probe.removeAttribute('src');probe.load();URL.revokeObjectURL(url);error?reject(error):resolve(value);};
    probe.preload='metadata';probe.onloadedmetadata=()=>finish(null,Math.round(probe.duration*1000));probe.onerror=()=>finish(Error('This browser cannot read that video. Choose an H.264 MP4.'));
    timer=setTimeout(()=>finish(Error('Could not read the video duration. Please choose the file again.')),20000);probe.src=url;
  });
}
function checkLength(video,actual){
  if(!Number.isFinite(actual)||Math.abs(actual-video.durationMs)>lengthMargin(video))throw Error(`That file is a different cut (${timecode(actual)}). This review needs ${timecode(video.durationMs)}. Choose the updated render; your comments are kept.`);
}

const canRememberFiles='showOpenFilePicker' in globalThis;
export async function pickVideoFile(){
  if(canRememberFiles){const [handle]=await window.showOpenFilePicker({id:'video-review',types:[{description:'Video',accept:{'video/*':['.mp4','.mov','.m4v','.webm','.mkv']}}]});return {file:await handle.getFile(),handle};}
  return new Promise((resolve,reject)=>{const input=Object.assign(document.createElement('input'),{type:'file',accept:'video/*'});input.onchange=()=>input.files[0]?resolve({file:input.files[0],handle:null}):reject(new DOMException('No file chosen','AbortError'));input.oncancel=()=>reject(new DOMException('No file chosen','AbortError'));input.click();});
}

async function browserBackend(events){
  const helper=createHelperClient({fetchImpl:(url,options)=>fetch(url,{...options,signal:AbortSignal.timeout(10000)})});
  const streams=new Map();
  let renders=new Map(),generation=0;
  const checking=file=>{if(file.size>256*1024*1024)events.onMediaNotice?.('Checking this file before opening it. A long video can take a minute.');};
  const identity=createFileIdentityCache({load:id=>idbGet('verified-hash:'+id),save:(id,record)=>idbSet('verified-hash:'+id,record),onCheck:checking});
  const checkChosen=async file=>{checking(file);return {file,fingerprint:await fileSha256(file)};};
  let state=(await idbGet('state'))||emptyReview();
  const files=new Map(),urls=new Map(),channel=new BroadcastChannel('video-review'),remoteRequests=new Map();let view={videoId:null,playheadMs:null};
  const fileIsOpen=v=>files.get(v.id)?.key===mediaKey(v)||(!v.mediaRevision&&streams.has(v.id));
  const contextState=()=>({videos:state.videos.map(({outgoing,incoming,...v})=>({...v,fileOpen:fileIsOpen(v)})),comments:state.comments,view});
  // The page holds on to its videos, e.g. in the prompt that asks for a file and in the transcript, so a change made
  // here or in another tab updates those same objects.
  function take(review){
    review.videos=review.videos.map(v=>{
      const held=state.videos.find(x=>x.id===v.id);if(!held)return v;
      for(const key in held)if(!(key in v))delete held[key];
      return Object.assign(held,v);
    });
    state=review;
  }
  async function change(edit){const {review,result}=await changeReview(edit);take(review);channel.postMessage('changed');relay.share();return result;}
  channel.onmessage=async event=>{
    const msg=event.data;
    if(msg?.type==='relay-status'){if(!relay.owner){relay.status=msg.status;events.onAgentStatus?.(msg.status);}return;}
    if(msg?.type==='relay-status-request'){if(relay.owner)channel.postMessage({type:'relay-status',status:relay.status});return;}
    if(msg?.type==='relay-command'&&relay.owner){try{const value=msg.method==='connect'?await relay.connect():msg.method==='disconnect'?relay.disconnect():null;channel.postMessage({type:'relay-result',id:msg.id,value});}catch(error){channel.postMessage({type:'relay-result',id:msg.id,error:error.message});}return;}
    if(msg?.type==='relay-result'){const pending=remoteRequests.get(msg.id);if(pending){remoteRequests.delete(msg.id);clearTimeout(pending.timer);msg.error?pending.reject(Error(msg.error)):pending.resolve(msg.value);}return;}
    take((await idbGet('state'))||state);relay.share();events.onExternalChange?.('tab');
  };

  // File objects are snapshots. Only a granted file handle can reread what is on disk now.
  function useFile(id,file,onDisk){const video=state.videos.find(v=>v.id===id);files.set(id,{file,key:mediaKey(video),onDisk});URL.revokeObjectURL(urls.get(id));const url=URL.createObjectURL(file);urls.set(id,url);relay.share();return {url};}
  async function rememberFile(v,file,handle){
    let remembered=false;
    if(handle){try{await idbSet('handle:'+v.id,handle);remembered=true;}catch{}}
    // A private browser copy covers ordinary file inputs and small review proxies.
    // File bytes are outside review state/backups and never enter the MCP relay.
    if(!handle||file.size<=128*1024*1024){try{await idbSet('media:'+v.id,{file,key:mediaKey(v)});remembered=true;}catch{if(!remembered)events.onMediaNotice?.('Video opened, but browser storage is full. Your notes are saved; the video will need reopening after refresh.');}}
    return remembered;
  }

  function current(id){const v=state.videos.find(x=>x.id===id);if(!v)throw Error(RULES.messages.unknownVideo);return v;}
  const videoStamp=(v,videos)=>JSON.stringify([v.id,v.versionOf,versionNumber(videos,v),v.durationMs,v.fps,v.keepRanges,v.fingerprint,v.fileSize,v.fileUnsure,v.mediaRevision,v.sha256,v.announced,v.incoming,v.outgoing,v.registrationUpdated]);
  const changedWhileOpening=()=>Object.assign(Error('The video changed while its file was being checked. Choose the updated file again.'),{changedMeanwhile:true});
  /** Whether a file is the one a version was reviewed with; null when what is known of that version's file cannot say. */
  async function isFileOf(video,file,fingerprint){
    // The hash a video was registered with is its first version's.
    const hash=[video.fingerprint,versionNumber(state.videos,video)===1?video.sha256:null].find(x=>/^[0-9a-f]{64}$/i.test(x??''));
    if(hash){
      return fingerprint===hash.toLowerCase();
    }
    if(video.fingerprint?.startsWith('sample-')&&await sampledFingerprint(file)!==video.fingerprint)return false;
    return video.fileSize&&video.fileSize!==file.size?false:null;
  }
  /** Opens a file for a version and remembers it. An older version takes its own file only; when nothing can say which
   * file that is, the reviewer's choice stays open to change (fileUnsure). On the newest, another file than the one
   * reviewed makes the new version the agent announced while this browser could not read the file. The same file ends
   * that announcement, unless words wait for the new render or the reviewer chose the file (chosen): it may be the old
   * file under its new name. */
  async function openFile({id},file,handle,chosen=false,legacyPermission=false){
    const asked=structuredClone(current(id)),expected=videoStamp(asked,state.videos);
    const checked=handle?await identity.read(id,handle):await checkChosen(file);file=checked.file;
    const fingerprint=checked.fingerprint,length=await measuredLength(file);
    let match=await isFileOf(asked,file,fingerprint);
    const legacyChoice=(chosen||legacyPermission)&&asked.fingerprint?.startsWith('sample-')&&match===false&&await sampledFingerprint(file)===asked.fingerprint;
    const legacyConfirmed=legacyChoice&&confirm('This looks like the video already reviewed here, but its old file record differs. Keep your notes with this file for this version?');
    if(legacyChoice&&!legacyConfirmed)throw new DOMException('File association cancelled','AbortError');
    if(legacyConfirmed)match=true;
    const canIdentify=legacyConfirmed||!asked.fingerprint&&asked.registrationUpdated||match===true||!asked.fingerprint&&match!==false||match===null&&asked.fingerprint?.startsWith('sample-')&&await sampledFingerprint(file)===asked.fingerprint;
    const manual=chosen&&!asked.versionOf&&!asked.announced&&!!asked.fingerprint&&!canIdentify;
    if(!asked.fingerprint&&asked.sha256&&!asked.announced&&!asked.registrationUpdated&&match===false)throw Error('That is another video. Choose the registered review file.');
    if(!manual&&!asked.versionOf&&!asked.announced&&!asked.outgoing&&!canIdentify)throw Error('The file changed. Wait for the agent to register the updated render.');
    let arrived=false,previousKey;const disowned=[];
    await change((saved,store)=>{
      const v=saved.videos.find(video=>video.id===id);if(!v)throw Error(RULES.messages.unknownVideo);
      if(videoStamp(v,saved.videos)!==expected)throw changedWhileOpening();
      const unopened=!v.fingerprint,number=versionNumber(saved.videos,v),others=versionsOf(saved.videos,v.id).filter(x=>x.id!==v.id&&x.fingerprint===fingerprint),other=others.find(x=>!(x.versionOf&&x.fileUnsure));
      if(other)throw Error(`That file is version ${versionNumber(saved.videos,other)} of this video. Choose the file of version ${number}.`);
      if(v.versionOf&&match===false&&!v.fileUnsure)throw Error(`That is another video. Choose the file of version ${number}.`);
      checkLength(v,length);previousKey=mediaKey(v);
      for(const x of others){
        disowned.push({id:x.id,key:mediaKey(x)});
        for(const key of ['fingerprint','fileSize','fileUnsure'])delete x[key];
        // Identity and private media are disowned together, so no tab can reopen the wrong bytes after commit.
        x.mediaRevision=crypto.randomUUID();
        for(const prefix of ['media:','handle:','verified-hash:'])store.delete(prefix+x.id);
      }
      arrived=!!(manual||v.announced&&(match===false||match===null&&v.incoming));
      if(arrived){applyRender(saved,id,{},{newFile:true,stamp:new Date().toISOString()});v.mediaRevision=crypto.randomUUID();Object.assign(v,{fingerprint,fileSize:file.size});}
      else{
        if(legacyConfirmed)v.identityCorrections=[...(v.identityCorrections||[]),{fingerprint:asked.fingerprint,sha256:asked.sha256,confirmedAt:new Date().toISOString()}];
        if(canIdentify||v.versionOf&&v.fileUnsure)Object.assign(v,{fingerprint,fileSize:file.size});
        if(v.versionOf){if(match===null)v.fileUnsure=true;}
        else if(match!==false){delete v.outgoing;if(v.announced&&chosen&&!unopened)v.fileUnsure=true;else if(!v.incoming&&!v.fileUnsure)delete v.announced;}
      }
    });
    for(const old of disowned)if(files.get(old.id)?.key===old.key){files.delete(old.id);URL.revokeObjectURL(urls.get(old.id));urls.delete(old.id);}
    if(arrived)await settleVersion(id,previousKey);
    const v=current(id),key=mediaKey(v),remembered=await rememberFile({...v},file,handle);
    if(mediaKey(current(id))!==key)throw changedWhileOpening();
    const opened={...useFile(id,file,true),remembered,fingerprint};
    if(arrived)events.onExternalChange?.('version');return opened;
  }

  /** Whether a video's file changed since it was reviewed: newFile is null when this browser cannot read the file now. */
  async function readChange(v,{action,render={}}){
    const opening=action==='open-video';if(v.versionOf)return {newFile:opening?null:false};
    const longer=render.durationMs!=null&&Math.abs(parseTime(render.durationMs)-v.durationMs)>lengthMargin(v);
    const handle=await idbGet('handle:'+v.id);
    if(v.fingerprint&&handle)try{
      if(await handle.queryPermission({mode:'read'})==='granted'){
        const {file,fingerprint}=await identity.read(v.id,handle),match=await isFileOf(v,file,fingerprint);
        if(match===false&&v.fingerprint?.startsWith('sample-')&&await sampledFingerprint(file)===v.fingerprint)return {newFile:null};
        if(match===true&&longer)return {newFile:true};
        return {newFile:match===null?null:!match,fingerprint,fileSize:file.size};
      }
    }catch(error){if(error.stuck)throw error;} // An unreadable handle leaves file identity unknown; a cached File cannot prove what is on disk now. A read that never ended fails the change, so the agent hears it.
    // Never opened here: a transcript is for the version that waits for its file, and a new mapping corrects a first one.
    const only=versionsOf(state.videos,v.id).length===1;
    if(!v.fingerprint&&(v.addedBy===RULES.agentAuthor||!only)&&(opening?only&&!longer:only||!state.transcripts?.[v.id]))return {newFile:false};
    return {newFile:null};
  }
  /** Saves a new version, which starts without a file. The private copy of the old file goes with the older version it
   * belongs to, after the save, so a copy never belongs to a version that is not stored. */
  async function settleVersion(id,previousKey){
    if(files.get(id)?.key===previousKey)files.delete(id);
    const copy=await idbGet('media:'+id);if(!copy)return;
    try{
      const sample=await sampledFingerprint(copy.file),whole=await fileSha256(copy.file),owner=versionsOf(state.videos,id).slice(1).find(x=>x.fingerprint?.startsWith('sample-')?x.fingerprint===sample:x.fingerprint===whole);
      if(!owner)return;await idbSet('media:'+owner.id,{...copy,key:mediaKey(owner)});
      if(files.get(id)?.key===copy.key)files.delete(id);
    }catch{return;} // An unreadable cached copy is left intact; that version asks for its own file.
    // Another tab may already have remembered the new render. Remove only the cache entry this operation replaced.
    const tx=(await openDb()).transaction('kv','readwrite'),store=tx.objectStore('kv'),read=store.get('media:'+id);
    await new Promise((resolve,reject)=>{read.onsuccess=()=>{if(read.result?.key===copy.key)store.delete('media:'+id);};tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error||read.error);tx.onabort=()=>reject(tx.error||Error('Browser storage was interrupted.'));});
  }
  /** File identity is read before a transaction; version changes and all comment remapping commit together. */
  function applyUpdate(saved,op,read,apply){
    const v=saved.videos.find(video=>video.id===op.cmd.videoId);if(!v)throw Error(RULES.messages.unknownVideo);
    if(videoStamp(v,saved.videos)!==read.expected)throw changedWhileOpening();
    const {newFile:changed,expected,...file}=read,opening=op.cmd.action==='open-video',unopenedRegistration=opening&&!v.fingerprint&&!!v.sha256,newFile=v.announced&&!changed?null:changed,stamp=new Date().toISOString(),previousKey=mediaKey(v),count=saved.videos.length,result=apply({newFile,stamp});
    if(unopenedRegistration)v.registrationUpdated=true;
    const settle=saved.videos.length>count;
    if(settle){v.mediaRevision=op.id;Object.assign(v,{fingerprint:undefined,fileSize:undefined,...(changed===true?file:{})});}
    else{
      if(file.fingerprint)delete v.outgoing;
      if(opening&&newFile===null&&(v.fingerprint||v.sha256||saved.transcripts?.[v.id])){announceRender(saved,v,stamp);v.mediaRevision=op.id;}
      else if(mediaKey(v)!==previousKey)v.mediaRevision=previousKey;
    }
    return {result,settle,previousKey};
  }

  // Changes on one video (all its versions) run one after another, in the order they came: words sent right after a render
  // must find that render in place. A line holds its last change, which ends with the render in it that did not open, if any.
  const lines=new Map(),answers=new Map();
  function runAgentOp(op){
    if(answers.has(op.id))return answers.get(op.id); // Delivered twice, e.g. after a reconnection.
    const {action,videoId,id,render,video}=op.cmd,about=videoId??video?.id??state.comments.find(c=>c.id===id)?.videoId,line=state.videos.find(v=>v.id===about)?.versionOf??about;
    const before=lines.get(line),answer=(async()=>{
      const failed=await before;
      return action==='set-transcript'&&failed?.videoId===videoId?{ok:false,error:`Not attached: the render before it did not open (${failed.error}) Call open_video again, then send these words again.`}:applyAgentOp(op);
    })();
    const last=answer.then(async result=>action==='open-video'&&Object.keys(render||{}).length?(result.ok?null:{videoId,error:result.error}):await before);
    lines.set(line,last);last.then(()=>{if(lines.get(line)===last)lines.delete(line);});
    answers.set(op.id,answer);if(answers.size>20)answers.delete(answers.keys().next().value);
    return answer;
  }
  /** Applies a change the agent queued, exactly once even if it is delivered twice. When the video changes while its file
   * is read, because the reviewer chose a file or another tab saved, the file is read again against the newer video. */
  async function applyAgentOp(op,tries=3){
    try{
      const {action,videoId}=op.cmd;let again=false,effect,read;
      if(action==='set-transcript'||action==='open-video'&&Object.keys(op.cmd.render||{}).length){const v=structuredClone(current(videoId)),expected=videoStamp(v,state.videos);read={...await readChange(v,op.cmd),expected};}
      let result=await change(saved=>{
        if(saved.appliedOps?.includes(op.id)){again=true;return {note:'Already applied'};}
        const find=id=>saved.videos.find(v=>v.id===id);let result;
        if(action==='open-video'){if(read)effect=applyUpdate(saved,op,read,options=>applyRender(saved,videoId,op.cmd.render,options));result=find(videoId);if(!result)throw Error(RULES.messages.unknownVideo);}
        else if(action==='set-transcript'){effect=applyUpdate(saved,op,read,options=>storeTranscript(saved,videoId,op.cmd.transcript,options));const transcript=effect.result;result={videoId,words:transcript.words.length,revision:transcript.revision,...(find(videoId).incoming?{note:'These words wait for the new render. The reviewer still has the version before it open.'}:{})};}
        else if(action==='get-transcript')result={videoId,transcript:saved.transcripts?.[videoId]??null};
        else if(action==='register-video'){const v=checkVideo(op.cmd.video,saved.videos);saved.videos.push(v);result={video:v,note:'The reviewer is asked to open the file to review it.'};}
        else{const c=applyChange(saved,op.cmd);result=c?{comment:describe(find(c.videoId),c)}:{};}
        saved.appliedOps=[...(saved.appliedOps||[]).slice(-99),op.id];return result;
      });
      if(again)return {ok:true,result};
      if(effect?.settle)await settleVersion(videoId,effect.previousKey);
      if(action==='open-video'){const outcome=await events.onOpenVideo?.(op.cmd),waiting=outcome==='waiting',moved=outcome==='moved',v=current(videoId),fileOpen=fileIsOpen(v);result={opened:waiting||moved?null:v.label,...(waiting?{waiting:v.label}:{}),at:op.cmd.atMs!=null?timecode(op.cmd.atMs):null,fileOpen,note:moved?'Not shown: the reviewer opened another video, or a newer request came. list_videos says which one is open.':waiting?'Not shown yet: the reviewer has something typed or chosen that is not saved. They see your request and choose when to open it.':fileOpen?'Shown in the reviewer’s tab.':'The updated cut is ready; choose its file once to remember it for refresh.'};}
      events.onExternalChange?.('agent',op.cmd);return {ok:true,result};
    }catch(e){return e.changedMeanwhile&&tries>1?applyAgentOp(op,tries-1):{ok:false,error:e.message};}
  }

  // The relay: one tab per browser talks to this session's Durable Object over a WebSocket.
  const NO_ANSWER={error:'No answer from Video Review. Try again.'};
  const relay={ws:null,known:null,unsent:[],owner:false,status:{connected:false,agents:[],waiting:false},key:null,hash:null,pendingToken:null,timer:null,fullBy:null,retry:1000,retryTimer:null,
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
      const ws=new WebSocket(`${location.protocol==='https:'?'wss':'ws'}://${location.host}/api/tab/${this.hash}`);this.ws=ws;this.base=null;this.legacy=null;
      ws.onopen=()=>{this.retry=1000;ws.send(JSON.stringify({type:'hello',key:this.key}));};
      ws.onmessage=async e=>{const msg=JSON.parse(e.data);
        if(this.ws!==ws)return;
        if(msg.type==='status'){this.known=ws;
          // A server without playheadUpdates also answers a token request without its id. A connection can outlive a change of
          // server, so only one that never had a newer status counts as older.
          this.legacy=!msg.playheadUpdates&&this.legacy!==false;
          for(const answer of this.unsent.splice(0))ws.send(answer);this.status=msg;events.onAgentStatus?.(msg);channel.postMessage({type:'relay-status',status:msg});this.share(true);}
        else if(msg.type==='need-context'&&msg.snapshot===this.base?.snapshot)this.share(true);
        else if(msg.type==='token'){const p=this.pendingToken;
          if(msg.id===undefined&&!this.legacy)this.renew();
          else if(p?.ws===ws&&(msg.id===undefined||msg.id===p.id))p.finish(msg);}
        else if(msg.type==='op'){this.known=ws;const result=await runAgentOp(msg.op),answer=JSON.stringify({type:'op-result',id:msg.op.id,...result});
          // The connection may have been replaced meanwhile. The server hears nothing before it knows this tab, so the answer waits for that.
          if(this.ws?.readyState===1&&this.known===this.ws)this.ws.send(answer);else this.unsent.push(answer);this.share(true);}};
      ws.onclose=()=>{if(this.ws!==ws)return;this.ws=null;this.status={...this.status,reconnecting:true};events.onAgentStatus?.(this.status);channel.postMessage({type:'relay-status',status:this.status});this.retryTimer=setTimeout(()=>this.open(),this.retry);this.retry=Math.min(this.retry*2,30000);};
    },
    /** Ends the open request and asks a new connection which server answers. A late answer stays behind on the old one. */
    renew(){const ws=this.ws;if(this.pendingToken?.ws===ws)this.pendingToken.finish(NO_ANSWER);this.open();ws.close();},
    share(now,viewOnly=false){
      // A seek can replace the timer for an edit, but must still send the whole edit.
      if(!viewOnly)this.base=null;
      clearTimeout(this.timer);
      const ws=this.ws;
      if(!this.status.connected||ws?.readyState!==1||this.known!==ws)return;
      // From the first change on, the whole state is due within 30 seconds. Later seeks do not move this deadline.
      this.fullBy??=performance.now()+30000;
      const wait=ms=>Math.max(0,Math.min(ms,this.fullBy-performance.now()));
      const send=()=>{
        if(this.ws!==ws||ws.readyState!==1||!this.status.connected)return;
        const context=contextState(),base=this.base;
        // File availability can change without a saved edit, for example after discovery.
        const videos=JSON.stringify(context.videos);
        if(base&&base.state===state&&base.videos===videos&&base.videoId===view.videoId&&performance.now()<this.fullBy){
          ws.send(JSON.stringify({type:'playhead',snapshot:base.snapshot,playheadMs:view.playheadMs}));
          // An older server that came back under this connection skips that message, so the whole state follows after 10 quiet seconds.
          this.timer=setTimeout(()=>this.share(true),wait(10000));
          return;
        }
        const snapshot=this.status.playheadUpdates?crypto.randomUUID():undefined;
        ws.send(JSON.stringify({type:'context',snapshot,state:context}));
        this.fullBy=null;
        this.base=snapshot?{snapshot,state,videos,videoId:view.videoId}:null;
      };
      now?send():this.timer=setTimeout(send,wait(150));
    },
    remote(method){return new Promise((resolve,reject)=>{const id=crypto.randomUUID(),timer=setTimeout(()=>{remoteRequests.delete(id);reject(Error('The review connection is restarting. Please try again shortly.'));},10000);remoteRequests.set(id,{resolve,reject,timer});channel.postMessage({type:'relay-command',method,id});});},
    async connect(){
      if(!this.owner)return this.remote('connect');
      if(this.ws?.readyState!==1)throw Error('Reconnecting to Video Review. Please try again shortly.');
      if(this.pendingToken)return this.pendingToken.promise;
      const id=crypto.randomUUID(),ws=this.ws;
      let finish;
      const promise=new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>this.ws===ws?this.renew():finish(NO_ANSWER),8000);
        finish=({token,error})=>{
          clearTimeout(timer);
          this.pendingToken=null;
          if(token)resolve(token);else reject(Error(error||'Could not connect. Try again.'));
        };
      });
      this.pendingToken={id,ws,promise,finish};
      try{ws.send(JSON.stringify({type:'create-token',id}));}
      catch{finish({error:'Could not connect. Try again.'});}
      return promise;
    },
    disconnect(){if(!this.owner)return this.remote('disconnect');this.ws?.readyState===1&&this.ws.send(JSON.stringify({type:'disconnect'}));},
  };

  return {
    mode:'browser',
    async discover(videoId){
      const request=++generation;
      const found=await discoverRenders(helper,videoId);
      if(request!==generation)return;
      renders=new Map(found.map(r=>[r.id,r]));
      for(const [id,render] of streams)if(render.videoId===videoId&&!renders.has(id))streams.delete(id);
      for(const video of state.videos){
        if(!video.mediaRevision&&renders.has(video.id))streams.set(video.id,renders.get(video.id));
      }
    },
    async openRender(id,probe){
      const render=renders.get(id);
      if(!render)throw Error('Choose a render from the current video folder.');
      const [info,transcript]=await Promise.all([probe(render.url),readRenderTranscript(helper,render)]);
      if(!renders.has(id))throw Error('The render changed. Choose it again from the library.');
      await change(saved=>saveRender(saved,render,info,transcript));
      streams.set(id,render);
    },
    async load(){relay.start();},
    videos:()=>state.videos, comments:()=>state.comments,
    async apply(cmd){await change(saved=>applyChange(saved,{...cmd,author:RULES.pageAuthor}));return state.comments;},
    async refresh(){return state.comments;},
    /** With the version it is of (onVersion), as the local app gives it: cuts saved on it say which render they were made on. */
    async transcript(v){const saved=state.transcripts?.[v.id];return saved?{...saved,onVersion:versionNumber(state.videos,v)}:null;},
    wordsVersion(v){const saved=state.transcripts?.[v.id];return saved?.words?JSON.stringify([versionNumber(state.videos,v),saved]):null;},
    async saveTranscript(v,data,{editsOnly=false}={}){
      try{return await change(saved=>storeTranscript(saved,v.id,data,{editsOnly}));}
      // Another tab may have saved what this one has not heard of, and the panel shows the newest after a refusal.
      catch(error){take(await idbGet('state').catch(()=>null)||state);throw error;} // A second read that fails is safe to drop: what this tab has stays, and the save's own error is shown.
    },
    setView(next){view=next;relay.share(false,true);},
    /** The video to play: a URL once the file is open, or what the reviewer needs to do first. */
    async media({id}){
      const v=current(id);
      if(streams.has(id)&&!v.mediaRevision&&!files.has(id))return {url:streams.get(id).url};
      const handle=await idbGet('handle:'+v.id);
      const cached=await idbGet('media:'+v.id),old=files.get(v.id),key=mediaKey(v);let staleHandle=false;
      if(handle){try{if(await handle.queryPermission({mode:'read'})==='granted'){
        const file=await readInTime(handle.getFile()),previous=old?.file||cached?.file;
        const same=previous&&file.size===previous.size&&file.lastModified===previous.lastModified;
        if((!old||old.key===key)&&(!cached||cached.key===key)||!same){
          if(same&&old?.key===key&&urls.has(v.id))return {url:urls.get(v.id)};
          return await openFile(v,file,handle);
        }else staleHandle=true;
      }}catch{staleHandle=true;}}
      if(old?.key===key&&urls.has(v.id))return {url:urls.get(v.id)};
      if(cached?.key===key&&cached.file instanceof Blob)return useFile(v.id,cached.file,false);
      if(handle&&!staleHandle)return {needsPermission:true,newRender:!!v.mediaRevision,fileName:v.fileName,grant:async()=>{if(await handle.requestPermission({mode:'read'})!=='granted')throw Error('Permission was not given.');return openFile(v,await handle.getFile(),handle,false,true);}};
      return {newRender:!!v.mediaRevision,fileName:v.fileName};
    },
    /** Opens the file for an existing version (an agent's new cut, or after the browser forgot it). */
    async attach(v,file,handle){const opened=await openFile(v,file,handle,true);await change(saved=>{const video=saved.videos.find(x=>x.id===v.id);if(video)video.fileName=file.name;});return opened;},
    async addVideo({file,handle,title,fps,durationMs}){
      const id=(title.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,60)||'video')+'-'+randomKey().slice(0,5).toLowerCase().replace(/[^a-z0-9]/g,'x');
      const checked=handle?await identity.read(id,handle):await checkChosen(file);file=checked.file;
      checkLength({durationMs,fps},await measuredLength(file));
      const entry={id,title,label:`${title} · ${file.name}`,fps,durationMs,fileName:file.name,fileSize:file.size,fingerprint:checked.fingerprint};
      const v=await change(saved=>{const video=checkVideo(entry,saved.videos);saved.videos.push(video);return video;}),mediaRemembered=await rememberFile({...v},file,handle);useFile(id,file,true);return {...v,mediaRemembered};
    },
    async searchVideos(query){
      const saved=new Set([...state.videos,...(state.archivedVideos||[]).map(a=>a.video)].map(v=>v.id));
      const available=[...renders.values()].filter(r=>!saved.has(r.id));
      return [...searchLibrary(available,{},query).map(row=>({...row,discovered:true})),
        ...searchLibrary(newestVideos(state.videos),state.transcripts||{},query)];
    },
    async removedVideos(){return newestVideos((state.archivedVideos||[]).map(x=>x.video));},
    async removeVideo(id){await change(saved=>{
      const family=versionsOf(saved.videos,id);if(!family.length)throw Error('Unknown video');
      for(const video of family){(saved.archivedVideos||(saved.archivedVideos=[])).push({video,comments:saved.comments.filter(c=>c.videoId===video.id),transcript:saved.transcripts?.[video.id]});if(saved.transcripts)delete saved.transcripts[video.id];}
      const gone=new Set(family.map(v=>v.id));saved.videos=saved.videos.filter(v=>!gone.has(v.id));saved.comments=saved.comments.filter(c=>!gone.has(c.videoId));
    });},
    async restoreVideo(id){await change(saved=>{
      const family=new Set(versionsOf((saved.archivedVideos||[]).map(x=>x.video),id).map(v=>v.id));if(!family.size)throw Error('No archived video found');
      for(const archive of saved.archivedVideos.filter(x=>family.has(x.video.id))){if(!saved.videos.some(v=>v.id===archive.video.id))saved.videos.push(archive.video);for(const c of archive.comments)if(!saved.comments.some(x=>x.id===c.id))saved.comments.push(c);if(archive.transcript)(saved.transcripts||(saved.transcripts={}))[archive.video.id]=archive.transcript;}
      saved.archivedVideos=saved.archivedVideos.filter(x=>!family.has(x.video.id));
    });},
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
