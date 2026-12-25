// Review rules shared by the browser and the Cloudflare Worker: timecodes, source mapping and comment changes.
// What a render does to a video's versions is in versions.js.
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

/** Move displayed comment times after a render, keeping immutable source anchors. Call applyRender (versions.js), which also saves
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
function checkReplyId(id){if(id!=null&&(typeof id!=='string'||!id||length(id)>LIMITS.idLength))throw Error(M.replyId);return id??null;}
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
      // textWas is the text the edit started from. Another text now was saved elsewhere, so the page shows both (now).
      if('textWas' in cmd&&text!==null&&c.text!==cmd.textWas&&c.text!==text)throw Object.assign(Error(M.textChanged),{now:c.text});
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
      const c=get(cmd.id),reply={id:checkReplyId(cmd.replyId)??uuid(),author:checkAuthor(cmd.author||RULES.pageAuthor),text:checkText(cmd.text),createdAt:now};
      // The page gives each reply an id, so a second press or a new try after a lost answer is the same reply.
      const sent=c.replies?.find(r=>r.id===reply.id);
      if(sent){if(sent.text!==reply.text||sent.author!==reply.author)throw Error(M.replyId);return c;}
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
