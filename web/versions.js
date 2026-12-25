// Every render is a version (docs/adr/0011-every-render-is-a-version.md): which entries are versions of one video, and
// what a render announced or applied does to them. announceRender and applyRender are the two ways in; everything else
// they need stays inside this file. review_store.py does the same for the local app, and the shared cases in
// tests/fixtures/review-rule-cases.json hold both to it.
import {RULES,checkRender,rebaseComments} from './review-core.js';

const M=RULES.messages;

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
/** Which cut it is and what it covers, as text. A cut that was shortened or joined since has another place. */
export const cutPlace=({id,kind,startMs,endMs})=>JSON.stringify([id,kind,startMs,endMs]);
/** The words now on a video, as a new render gets them: without cuts that belong to the version before it (keptCuts,
 * see storeTranscript). */
const forRender=(video,transcript)=>transcript&&video.outgoing?.keptCuts?{...transcript,draftEdits:(transcript.draftEdits||[]).filter(e=>!video.outgoing.keptCuts.includes(cutPlace(e)))}:transcript;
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
  // carried: these are still the words of the version before it, until the render's own come in.
  if(transcript)(state.transcripts||(state.transcripts={}))[video.id]=transcript===reviewed.transcript?{...transcript,carried:true}:transcript;else if(state.transcripts)delete state.transcripts[video.id];
  rebaseComments(video,[...state.comments,...state.deleted??[]],keepRanges,durationMs);bringOpenComments(state,video,keepRanges,durationMs);
  return Object.assign(video,{keepRanges,durationMs},stamp?{arrivedAt:stamp}:{});
}

/** Records that the agent announced a render which looks the same as the version under review, while its file cannot be
 * read. The version under review stays as it is until the file is open (announced). A transcript that came in ahead of
 * the announcement is the render's, so it waits too (incoming), and the reviewed version gets its own back, with the
 * preview cuts made on it. */
export function announceRender(state,video,stamp){
  const {outgoing}=video,sent=forRender(video,state.transcripts?.[video.id]);delete video.outgoing;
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
  const words=forRender(video,live.transcript),same=!!outgoing&&spoken(outgoing.transcript)===spoken(live.transcript),ahead=!!outgoing&&!same&&sameMapping(keepRanges,video.keepRanges)&&durationMs<=video.durationMs+lengthMargin(video)&&fits(words,durationMs,video.fps);
  if(newFile??(recut||!!outgoing&&!sameMapping(keepRanges,outgoing.keepRanges)))
    return nextVersion(state,video,{keepRanges,durationMs},{reviewed:(ahead||same||transcript)&&outgoing||live,transcript:transcript??(ahead||!recut?words:undefined),stamp});
  rebaseComments(video,[...state.comments,...state.deleted??[]],keepRanges,durationMs);return Object.assign(video,changes);
}
