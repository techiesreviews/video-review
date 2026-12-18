// Review rules shared by the browser and the Cloudflare Worker: timecodes, source mapping and comment changes.
// The rules themselves (fields, limits, who may write and edit, messages) are in review-rules.json, which
// review_store.py reads for the local Python app; tests/fixtures/review-rule-cases.json is run against both.
import RULES from './review-rules.json' with {type:'json'};
import {frame,timecode} from './time-format.js';

export {RULES,timecode};
export const AUTHORS=RULES.authors;
const M=RULES.messages,LIMITS=RULES.limits,TRIM=new Set(RULES.trimCharacters);
const SECONDS=new RegExp(RULES.patterns.seconds),TIMECODE=new RegExp(RULES.patterns.timecode),VIDEO_ID=new RegExp(RULES.patterns.videoId);
/** Length in characters (code points), as Python counts it: an emoji is one character, not two. */
const length=text=>[...text].length;
function trim(text){let a=0,b=text.length;while(a<b&&TRIM.has(text[a]))a++;while(b>a&&TRIM.has(text[b-1]))b--;return text.slice(a,b);}


/** Milliseconds from a number, or from h:mm:ss.mmm, m:ss.mmm or seconds. */
export function parseTime(value){
  if(value===null||value===undefined||value==='')return null;
  if(typeof value==='boolean'||(typeof value==='number'&&!Number.isFinite(value)))throw Error(M.time);
  if(typeof value==='number')return Math.round(value);
  const text=trim(String(value));
  if(SECONDS.test(text))return Math.round(Number(text)*1000);
  const m=text.match(TIMECODE);
  if(!m||Number(m[3])>59||(m[1]&&Number(m[2])>59))throw Error(M.timeFormat);
  return (Number(m[1]||0)*3600+Number(m[2])*60+Number(m[3]))*1000+Number((m[4]||'0').padEnd(3,'0'));
}

const round3=n=>Math.round(n*1000)/1000;
export function sourceSpans(video,startMs,endMs){
  const fps=video.fps,start=startMs*fps/1000,end=(endMs??startMs)*fps/1000;let cursor=0;const spans=[];
  for(const [a,b] of video.keepRanges||[]){
    const finish=cursor+b-a;
    if(endMs===null||endMs===undefined){if(start>=cursor&&start<finish)spans.push({sourceFrame:round3(a+start-cursor),sourceMs:round3((a+start-cursor)*1000/fps)});}
    else if(start<finish&&end>cursor){const lo=a+Math.max(0,start-cursor),hi=a+Math.min(b-a,end-cursor);spans.push({sourceStartFrame:round3(lo),sourceEndFrame:round3(hi),sourceStartMs:round3(lo*1000/fps),sourceEndMs:round3(hi*1000/fps)});}
    cursor=finish;
  }
  return spans;
}

/** Where a frame of the original recording lands in the review file, in ms: inside a keep range it maps
 * straight through; a frame that was cut snaps to the nearest kept frame, never past durationMs. */
export function reviewMsAt(frame,keepRanges,fps,durationMs){
  let cursor=0,best={distance:Infinity,at:0};
  for(const [a,b] of keepRanges||[]){
    const clamped=Math.max(a,Math.min(b,frame)),distance=Math.abs(frame-clamped);
    if(distance<best.distance)best={distance,at:cursor+clamped-a};
    if(frame>=a&&frame<b)return Math.round((cursor+frame-a)*1000/fps);
    cursor+=b-a;
  }
  return Math.min(durationMs,Math.round(best.at*1000/fps));
}

/** Move displayed comment times after a render, keeping immutable source anchors. Call applyRender, which also saves
 * the new mapping on the video, rather than this alone. */
export function rebaseComments(video,comments,keepRanges,durationMs){
  const same=JSON.stringify(video.keepRanges)===JSON.stringify(keepRanges);if(same)return;
  const mapped=frame=>reviewMsAt(frame,keepRanges,video.fps,durationMs);
  for(const comment of comments){if(comment.videoId!==video.id)continue;
    const spans=comment.sourceSpans??comment.editRequest?.sourceSpans??sourceSpans(video,comment.startMs,comment.endMs);
    if(!spans.length)continue;comment.sourceSpans=spans;
    comment.beforeRecut={startMs:comment.startMs,endMs:comment.endMs};
    const first=spans[0],last=spans.at(-1),start=mapped(first.sourceStartFrame??first.sourceFrame),end=comment.endMs!=null?mapped(last.sourceEndFrame??last.sourceFrame):null;
    comment.startMs=start;comment.endMs=end>start?end:null;
  }
}

/** The newest version of every video. An older version is an entry of its own whose versionOf names the video it was. */
export const newestVideos=videos=>videos.filter(v=>!v.versionOf);
/** Every version of one video, newest first, from the id of any of them. */
export function versionsOf(videos,id){
  const main=videos.find(v=>v.id===id)?.versionOf??id;
  return [...videos.filter(v=>v.id===main),...videos.filter(v=>v.versionOf===main).sort((a,b)=>b.version-a.version)];
}
/** 1 for the first version of a video, counting up. The newest has no number of its own: it is one past the older ones. */
export const versionNumber=(videos,video)=>video.version??1+(versionsOf(videos,video.id)[1]?.version??0);

/** How far a file's measured length may be from the length on a video before it counts as another cut, in ms. */
export const lengthMargin=video=>Math.max(60,1000/video.fps);

const sameMapping=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
/** The words, joins and mapping of a transcript as text to compare, without the reviewer's own preview cuts. */
const spoken=t=>JSON.stringify([(t?.words||[]).map(w=>[w.id,w.text,w.startMs,w.endMs]),t?.cuts||[],t?.keepRanges??null]);
/** Whether everything timed in a transcript lies inside a cut of this length. */
function fits(transcript,durationMs,fps){
  const {words,cuts,draftEdits,keepRanges}=transcript??{},inside=edit=>edit.endMs<=durationMs&&(edit.takenIn||[]).every(inside);
  return (words||[]).every(w=>w.endMs<=durationMs+50)&&(cuts||[]).every(c=>c.atMs<=durationMs)&&(draftEdits||[]).every(inside)&&
    (!keepRanges||Math.abs(keepRanges.reduce((n,[a,b])=>n+b-a,0)*1000/fps-durationMs)<=1000/fps);
}

/** Keeps the reviewed version of a video as an entry of its own, before a new render takes over the video's id: its
 * length, its own transcript and source mapping, and the comments marked done on it. What identifies the file goes with
 * it, so the video knows nothing about the new render's file until that is read. The hash the video was registered with
 * is the first version's: it stays listed under the video's id as well, and later versions do not get it. */
function keepVersion(state,video,{transcript,keepRanges}){
  const taken=id=>[...state.videos,...(state.archivedVideos||[]).map(x=>x.video)].some(v=>v.id===id);
  const version=versionNumber(state.videos,video),base=`${video.id.slice(0,80)}.v${version}`;
  let id=base;for(let n=2;taken(id);n++)id=`${base}-${n}`;
  const {outgoing,incoming,announced,fileUnsure,...entry}=video,done=[...state.comments,...(state.deleted||[])].filter(c=>c.videoId===video.id&&(c.status??'open')!=='open');
  rebaseComments(video,done,keepRanges,video.durationMs);for(const comment of done)comment.videoId=id;
  if(transcript)state.transcripts[id]=structuredClone(transcript);
  if(version>1)delete entry.sha256;
  state.videos.push({...entry,keepRanges,id,versionOf:video.id,version});
  for(const key of ['outgoing','incoming','announced','fingerprint','fileSize','fileUnsure'])delete video[key];
}

/** Brings the comments still open on older versions to the newest one, each from its own version's source mapping. */
function bringOpenComments(state,video,keepRanges,durationMs){
  for(const older of versionsOf(state.videos,video.id).slice(1)){
    const open=[...state.comments,...(state.deleted||[])].filter(c=>c.videoId===older.id&&(c.status??'open')==='open');
    rebaseComments(older,open,keepRanges,durationMs);for(const comment of open)comment.videoId=video.id;
  }
}

/** Makes a render the newest version of a video. reviewed is the transcript and mapping the version before it keeps;
 * transcript is the new render's own, or nothing when it has none yet. */
function nextVersion(state,video,{keepRanges,durationMs},{reviewed,transcript,stamp}){
  keepVersion(state,video,reviewed);
  if(transcript)(state.transcripts||(state.transcripts={}))[video.id]=transcript;else if(state.transcripts)delete state.transcripts[video.id];
  rebaseComments(video,[...state.comments,...state.deleted??[]],keepRanges,durationMs);bringOpenComments(state,video,keepRanges,durationMs);
  return Object.assign(video,{keepRanges,durationMs},stamp?{arrivedAt:stamp}:{});
}

/** Records that the agent announced a render which looks the same as the version under review, while its file cannot be
 * read. The version under review stays as it is until the file is open (announced). A transcript that came in ahead of
 * the announcement is the render's, so it waits too (incoming), and the reviewed version gets its own back, with the
 * preview cuts made on it. */
export function announceRender(state,video,stamp){
  const {outgoing}=video,sent=state.transcripts?.[video.id];delete video.outgoing;
  if(outgoing?.transcript){
    video.incoming={transcript:sent,keepRanges:video.keepRanges};
    rebaseComments(video,[...state.comments,...state.deleted??[]],outgoing.keepRanges,video.durationMs);
    video.keepRanges=outgoing.keepRanges;state.transcripts[video.id]=outgoing.transcript;
  }
  video.announced??=stamp;
}

/** Records a render under a video's id: its new length and source mapping, after moving the comments to their places in
 * the new cut. A render in a new file is a new version, and the one before it is kept as an older version. newFile says
 * whether the file changed; left out or null when nobody can tell, a new length or mapping counts as a new file. The
 * words and preview cuts of another cut do not fit the new one, so they stay with the older version only. The render's
 * own transcript is the one given here, or the one that came in ahead of it. A different render than the one announced
 * before it makes that one a version of its own too. stamp is when the new version came in. Nothing else runs in
 * between (the local app holds the comments' lock for this), so a comment added next is mapped with the new frames. */
export function applyRender(state,videoId,render,{newFile,stamp,transcript}={}){
  const video=state.videos.find(v=>v.id===videoId);if(!video)throw Error(M.unknownVideo);
  const changes=checkRender(render);if(!Object.keys(changes).length&&!newFile)return video;
  if(video.versionOf&&newFile!==false)throw Error(M.olderVersion);
  const live={transcript:state.transcripts?.[video.id],keepRanges:video.keepRanges};
  if(video.announced&&newFile!==false){
    const waiting=video.incoming??live,another=changes.durationMs!==undefined&&changes.durationMs!==video.durationMs||changes.keepRanges&&!sameMapping(changes.keepRanges,waiting.keepRanges);
    if(another&&!transcript){
      nextVersion(state,video,{keepRanges:waiting.keepRanges,durationMs:video.durationMs},{reviewed:live,transcript:waiting.transcript,stamp:typeof video.announced==='string'?video.announced:stamp});
      return applyRender(state,videoId,render,{newFile:true,stamp});
    }
    if(newFile||!sameMapping(waiting.keepRanges,live.keepRanges))
      return nextVersion(state,video,{durationMs:video.durationMs,keepRanges:waiting.keepRanges,...changes},{reviewed:live,transcript:transcript??waiting.transcript,stamp});
    return Object.assign(video,changes);
  }
  const {keepRanges,durationMs}={...video,...changes},{outgoing}=video,recut=durationMs!==video.durationMs||!sameMapping(keepRanges,video.keepRanges);
  // Words that came in before the render are the render's own only when they are new, have its mapping and fit in it.
  // The same words sent again still took the reviewed version's preview cuts with them, so it gets those back.
  const same=!!outgoing&&spoken(outgoing.transcript)===spoken(live.transcript),ahead=!!outgoing&&!same&&sameMapping(keepRanges,video.keepRanges)&&durationMs<=video.durationMs+lengthMargin(video)&&fits(live.transcript,durationMs,video.fps);
  if(newFile??(recut||!!outgoing&&!sameMapping(keepRanges,outgoing.keepRanges)))
    return nextVersion(state,video,{keepRanges,durationMs},{reviewed:(ahead||same||transcript)&&outgoing||live,transcript:transcript??(ahead||!recut?live.transcript:undefined),stamp});
  rebaseComments(video,[...state.comments,...state.deleted??[]],keepRanges,durationMs);return Object.assign(video,changes);
}

/** Replies, with a legacy single `resolution` shown as an AI reply. */
export function thread(c){const replies=[...(c.replies||[])];if(c.resolution&&!replies.some(r=>r.legacy))replies.unshift({id:'resolution',author:RULES.agentAuthor,text:c.resolution,createdAt:c.updatedAt||c.createdAt,legacy:true});return replies;}

/** When the reviewer last said something on this comment: writing it, editing it, changing its labels or replying. */
export function reviewerStamp(c){let stamp=(c.author||RULES.pageAuthor)===RULES.pageAuthor?c.createdAt||'':'';for(const at of [c.editedAt,c.labelsEditedAt])if(at>stamp)stamp=at;for(const r of c.replies||[])if(r.author===RULES.pageAuthor&&r.createdAt>stamp)stamp=r.createdAt;return stamp;}

/** What the reviewer asked an agent to do, in one field: the comment's current text is the instruction. */
function agentRequest(video,c){
  const e=c.editRequest,hasEnd=c.endMs!==null&&c.endMs!==undefined;
  return {type:'change',instruction:c.text,quote:e.quote??null,wordIds:e.wordIds||[],firstWordId:e.firstWordId??null,lastWordId:e.lastWordId??null,
    startFrame:frame(c.startMs,video.fps),endFrame:hasEnd?frame(c.endMs,video.fps):null,
    sourceSpans:c.sourceSpans??e.sourceSpans??sourceSpans(video,c.startMs,hasEnd?c.endMs:null),transcriptRevision:e.transcriptRevision??null,...(e.cutId?{cutId:e.cutId}:{})};
}

export function describe(video,c){
  const fps=video.fps,hasEnd=c.endMs!==null&&c.endMs!==undefined;
  return {id:c.id,videoId:c.videoId,status:c.status,author:c.author||RULES.pageAuthor,text:c.text,labels:c.labels??[],
    start:timecode(c.startMs),end:hasEnd?timecode(c.endMs):null,startMs:c.startMs,endMs:hasEnd?c.endMs:null,
    startFrame:frame(c.startMs,fps),endFrame:hasEnd?frame(c.endMs,fps):null,
    sourceSpans:c.sourceSpans??c.editRequest?.sourceSpans??sourceSpans(video,c.startMs,hasEnd?c.endMs:null),
    ...(c.editRequest?{editRequest:c.editRequest}:{}),
    ...(c.editRequest?.type==='change'?{agentRequest:agentRequest(video,c)}:{}),
    replies:thread(c).map(r=>({author:r.author,text:r.text,createdAt:r.createdAt})),createdAt:c.createdAt};
}

export function checkLabels(labels){
  if(!Array.isArray(labels)||labels.some(label=>!RULES.labels.includes(label)))throw Error(M.labels);
  return RULES.labels.filter(label=>labels.includes(label));
}

function checkText(text){if(text==null)text='';if(typeof text!=='string')throw Error(M.text);text=trim(text);if(!text||length(text)>LIMITS.textLength)throw Error(M.text);return text;}
function checkAuthor(author){if(!AUTHORS.includes(author))throw Error(M.author);return author;}
function checkKeepRanges(ranges){
  if(!Array.isArray(ranges)||!ranges.every(r=>Array.isArray(r)&&r.length===2&&r.every(n=>typeof n==='number'&&Number.isFinite(n))&&r[0]>=0&&r[0]<r[1]))throw Error(M.keepRanges);
  return ranges;
}
const uuid=()=>crypto.randomUUID();

export function checkEditRequest(request,video,startMs,endMs){
  if(request==null)return null;
  if(!request||typeof request!=='object'||Array.isArray(request)||!RULES.editRequestTypes.includes(request.type))throw Error(M.editRequest);
  const result={type:request.type};
  for(const key of RULES.selectionFields)if(request[key]!=null){
    if(typeof request[key]!=='string'||length(request[key])>(key==='quote'?LIMITS.quoteLength:LIMITS.idLength))throw Error(M.selection);
    result[key]=request[key];
  }
  result.sourceSpans=sourceSpans(video,startMs,endMs);
  if(request.type==='change'){
    const ids=request.wordIds??[];
    if(!Array.isArray(ids)||ids.length>LIMITS.wordIds||ids.some(id=>typeof id!=='string'||length(id)>LIMITS.idLength))throw Error(M.wordIds);
    result.wordIds=[...ids];result.startFrame=frame(startMs,video.fps);result.endFrame=endMs==null?null:frame(endMs,video.fps);
  }
  if(request.type==='restore'){
    const {sourceStartMs:a,sourceEndMs:b,sourceDurationMs:d}=request;
    if(![a,b,d].every(Number.isFinite)||a<0||b<=a||b>d||d>LIMITS.sourceDurationMs)throw Error(M.restoreRange);
    result.sourceStartMs=Math.round(a);result.sourceEndMs=Math.round(b);result.sourceDurationMs=Math.round(d);
    if(request.sourceId!=null){if(typeof request.sourceId!=='string'||length(request.sourceId)>LIMITS.idLength)throw Error(M.sourceId);result.sourceId=request.sourceId;}
    result.sourceSpans=[{sourceStartFrame:round3(a*video.fps/1000),sourceEndFrame:round3(b*video.fps/1000),sourceStartMs:round3(a),sourceEndMs:round3(b)}];
  }
  return result;
}

/** Applies one change to {videos, comments} in place and returns the changed comment (null for a delete). The last few
 * deleted comments stay in `deleted`, so Undo brings back the saved comment and not a copy from the page. */
export function applyChange(state,cmd,now=new Date().toISOString()){
  const items=state.comments;
  const get=id=>{const c=items.find(x=>x.id===id);if(!c)throw Error(M.commentNotFound);return c;};
  switch(cmd.action){
    case 'add':{
      const video=state.videos.find(v=>v.id===cmd.videoId);if(!video)throw Error(M.unknownVideo);
      const start=cmd.startMs,end=cmd.endMs??null;
      if(!Number.isInteger(start)||start<0||start>video.durationMs)throw Error(M.timestampOutside);
      if(end!==null&&(!Number.isInteger(end)||end<=start||end>video.durationMs))throw Error(M.rangeEnd);
      const c={id:uuid(),videoId:video.id,startMs:start,endMs:end,text:checkText(cmd.text),category:cmd.category||RULES.defaultCategory,status:RULES.newStatus,author:checkAuthor(cmd.author||RULES.pageAuthor),createdAt:cmd.createdAt||now,replies:[]};
      if('labels' in cmd)c.labels=checkLabels(cmd.labels);
      c.sourceSpans=sourceSpans(video,start,end);
      if(cmd.editRequest!=null)c.editRequest=checkEditRequest(cmd.editRequest,video,start,end);
      if(c.editRequest?.type==='restore')c.sourceSpans=c.editRequest.sourceSpans;
      // A browser sends a request again by itself when the connection drops before the answer. The page stamps each
      // comment, so the same stamp on the same comment is that second copy.
      const same=['videoId','createdAt','text','startMs','endMs','author'],sent=cmd.createdAt&&items.find(x=>same.every(k=>x[k]===c[k]));
      if(sent)return sent;
      items.push(c);return c;
    }
    case 'update':{
      const c=get(cmd.id);
      // Everything is checked before anything changes, so a refused change leaves the comment as it was.
      if('status' in cmd&&!RULES.statuses.includes(cmd.status))throw Error(M.status);
      if('text' in cmd&&!RULES.textEditableBy.includes(c.author||RULES.pageAuthor))throw Error(M.notYourComment);
      const text='text' in cmd?checkText(cmd.text):null;
      if('labels' in cmd){
        let labels=checkLabels(cmd.labels);
        // labelsWere is what the reviewer saw on opening the labels: only what they changed counts, the rest stays as it is now.
        if('labelsWere' in cmd){const were=checkLabels(cmd.labelsWere),current=c.labels??[],picked=labels;labels=RULES.labels.filter(l=>(picked.includes(l)===were.includes(l)?current:picked).includes(l));}
        // An agent watching for news hears about the reviewer's label changes, not about its own.
        if(cmd.author===RULES.pageAuthor&&labels.join()!==(c.labels??[]).join())c.labelsEditedAt=now;
        c.labels=labels;
      }
      if('status' in cmd)c.status=cmd.status;
      if(text!==null){c.text=text;c.editedAt=now;}
      c.updatedAt=now;return c;
    }
    case 'reply':{
      const c=get(cmd.id),reply={id:uuid(),author:checkAuthor(cmd.author||RULES.pageAuthor),text:checkText(cmd.text),createdAt:now};
      (c.replies||(c.replies=[])).push(reply);
      if(RULES.statuses.includes(cmd.status))c.status=cmd.status;
      c.updatedAt=now;return c;
    }
    case 'delete':{
      const c=get(cmd.id);state.comments=items.filter(x=>x.id!==cmd.id);
      state.deleted=[...(state.deleted??[]).filter(x=>x.id!==c.id),c].slice(-LIMITS.deletedComments);return null;
    }
    case 'restore':{
      const c=state.deleted?.find(x=>x.id===cmd.id);if(!c||items.some(x=>x.id===c.id))throw Error(M.restoreComment);
      if(!state.videos.some(v=>v.id===c.videoId))throw Error(M.unknownVideo);
      state.deleted=state.deleted.filter(x=>x!==c);items.push(c);return c;
    }
    default:throw Error(M.action);
  }
}

/** Checks the new duration and keepRanges the agent sends after re-rendering a video under the same file name. */
export function checkRender({durationMs,keepRanges}={}){
  const changes={};
  if(durationMs!==undefined&&durationMs!==null){changes.durationMs=parseTime(durationMs);if(!(changes.durationMs>0))throw Error(M.duration);}
  if(keepRanges!==undefined&&keepRanges!==null)changes.keepRanges=checkKeepRanges(keepRanges);
  return changes;
}

/** Checks a new video version announced by the agent or added in the browser. */
export function checkVideo(entry,videos){
  for(const key of ['id','title','label','fps','durationMs'])if(entry[key]===undefined||entry[key]===null||entry[key]==='')throw Error(`Missing ${key}`);
  if(!VIDEO_ID.test(entry.id))throw Error(M.videoIdFormat);
  if(videos.some(v=>v.id===entry.id))throw Error(M.videoIdTaken);
  const fps=Number(entry.fps),durationMs=parseTime(entry.durationMs);
  if(!(fps>0))throw Error(M.fps);
  if(!(durationMs>0))throw Error(M.duration);
  const keep=checkKeepRanges(entry.keepRanges||[[0,frame(durationMs,fps)]]);
  if(entry.sha256!=null&&!/^[0-9a-f]{64}$/i.test(entry.sha256))throw Error('sha256 must be 64 hex digits');
  return {id:entry.id,title:String(entry.title),label:String(entry.label),fps,durationMs,keepRanges:keep,fileName:entry.fileName?String(entry.fileName):null,fileSize:entry.fileSize??null,fingerprint:entry.fingerprint??null,sha256:entry.sha256?.toLowerCase()??null,addedBy:entry.addedBy||RULES.pageAuthor,createdAt:entry.createdAt||new Date().toISOString()};
}
