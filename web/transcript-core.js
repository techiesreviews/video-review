import {mergeCuts,normalizeDraftEdits} from './cut-core.js';
import {reviewMsAt,RULES} from './review-core.js';
import {applyRender,announceRender,cutPlace,versionNumber,versionsOf} from './versions.js';
// Word timings are navigation/review anchors, never a claim that a cut sounds right.
export function normalizeTranscript(data, durationMs=Infinity, videoFps=null) {
  let input=Array.isArray(data)?data:(data?.words??data?.transcript??data?.paragraphs);
  if(!Array.isArray(input))throw Error('Choose a word-timed JSON transcript, such as a HappyScribe JSON export.');
  if(input.some(p=>p&&Array.isArray(p.words)))input=input.flatMap(p=>p.words||[]).filter(w=>(w.type||'word')==='word');
  if(!input.length||input.length>50000)throw Error('The transcript must contain 1–50,000 timed words.');
  let previous=-1;const ids=new Set();
  const words=input.map((w,i)=>{
    const array=Array.isArray(w),text=String(array?w[0]:w.text??'').trim();
    const startMs=Math.round(array?w[1]*1000:w.startMs??(w.data_start??w.start)*1000);
    const endMs=Math.round(array?w[2]*1000:w.endMs??(w.data_end??w.end)*1000);
    if(!text||text.length>500||!Number.isFinite(startMs)||!Number.isFinite(endMs)||startMs<0||endMs<startMs||startMs<previous)
      throw Error(`Word ${i+1} has missing or invalid timing. Paragraph-only timestamps cannot align individual words.`);
    if(endMs>durationMs+50)throw Error('This transcript is longer than the video. Use the transcript derived for this cut, or open the original recording.');
    previous=startMs;const id=String(w.id??(w.rawWordId!=null?'W'+String(w.rawWordId).padStart(4,'0'):'word-'+(i+1)));
    if(ids.has(id)||id.length>120)throw Error('Transcript word IDs must be unique.');ids.add(id);
    const word={id,text,startMs,endMs};
    for(const key of ['sourceStartMs','sourceEndMs'])if(Number.isFinite(w[key]))word[key]=w[key];
    if(w.clipId!=null)word.clipId=String(w.clipId).slice(0,120);
    return word;
  });
  const cuts=(data?.cuts||[]).map((c,i)=>{
    if(!Number.isFinite(c.atMs)||c.atMs<0||c.atMs>durationMs)throw Error('A transcript cut lies outside this video.');
    return {id:String(c.id??'J'+(i+1)).slice(0,100),atMs:Math.round(c.atMs),risk:!!c.risk};
  });
  const mapping={};
  if(data?.keepRanges!=null){
    const fps=Number(data.fps),ranges=data.keepRanges;
    if(!Number.isFinite(fps)||fps<=0||(videoFps!=null&&Math.abs(fps-videoFps)>.001))throw Error('The transcript frame rate does not match this video.');
    if(!Array.isArray(ranges)||!ranges.length||!ranges.every(r=>Array.isArray(r)&&r.length===2&&r.every(Number.isFinite)&&r[0]>=0&&r[1]>r[0]))throw Error('Invalid transcript source mapping.');
    const frames=ranges.reduce((n,[a,b])=>n+b-a,0);
    if(Math.abs(frames/fps*1000-durationMs)>1000/fps)throw Error('The transcript source mapping belongs to a different cut.');
    mapping.keepRanges=ranges.map(r=>[...r]);mapping.fps=fps;
  }
  let original=null;
  if(data?.original!=null){
    const o=data.original;if(!o||!Number.isFinite(o.durationMs)||o.durationMs<=0||o.durationMs>86400000)throw Error('Invalid original recording duration.');
    const source=normalizeTranscript({words:o.words},o.durationMs).words,sourceIds=new Set(source.map(w=>w.id));
    if(words.some(w=>!sourceIds.has(w.id)))throw Error('The original transcript must share the review transcript’s word IDs.');
    original={durationMs:Math.round(o.durationMs),label:String(o.label||'Original recording').slice(0,120),sourceId:String(o.sourceId||'').slice(0,120),words:source};
  }
  return {schemaVersion:1,revision:String(data?.revision??'imported').slice(0,120),...mapping,...(original?{original}:{}),
    label:String(data?.label??'Word-timed transcript').slice(0,120),words,cuts,draftEdits:normalizeDraftEdits(data?.draftEdits||[],durationMs)};
}

/** Saves a transcript in the browser's review state. A new source mapping in it moves the video's comments to their
 * places in the new mapping, as saving a transcript in the local app does. editsOnly: a save of its preview cuts only,
 * applied to the newest cuts on the saved transcript, and refused when the saved words are no longer the ones they were
 * made on (a new render or an import came in), or when data.onVersion, the version they were made on, is no longer this
 * one (a new render with the same words). Without editsOnly the reviewer's cuts stay too, as long as the render and
 * its mapping are the same (keepCuts). newFile and stamp are applyRender's: a transcript alone corrects the version it is for, so
 * it makes a new version only when the video's file is known to have changed. With newFile null nobody can tell yet: the
 * video then remembers the transcript and mapping it had (outgoing), for the older version if a new file does turn up.
 * Once a render is announced that cannot be read yet, the words are that render's and wait with it (incoming). A version
 * nobody has opened yet can be announced twice. A repeat without preview cuts keeps the saved cuts; an explicit change
 * to those cuts stays with the render it was sent for. */
export function storeTranscript(state,videoId,data,{editsOnly=false,newFile=false,stamp}={}){
  const video=state.videos.find(v=>v.id===videoId);if(!video)throw Error(RULES.messages.unknownVideo);
  if(editsOnly){
    // Changed words are checked first: after a shorter render the old words are longer than the video, and the page
    // must hear that the words changed, so it loads the newer ones. Only the cut list is written, onto the saved
    // transcript, so newer joins or labels stay as they are.
    if(!Array.isArray(data?.words))throw Error('A word-timed transcript is required');
    const saved=state.transcripts?.[video.id];
    const version=versionNumber(state.videos,video);
    if(!sameWords(saved,data)||data.onVersion!=null&&data.onVersion!==version)throw Error(RULES.messages.transcriptChanged);
    if(data.onVersion==null&&version>1)throw Error(RULES.messages.oldPage); // A page from before that field cannot say which version its cuts are for.
    // The reviewer went on cutting the same words the agent sent again, so these cuts are the newer ones.
    if(sameWords(video.outgoing?.transcript,data))delete video.outgoing;
    return state.transcripts[video.id]={...saved,draftEdits:onNewestCuts(data,normalizeTranscript(data,video.durationMs,video.fps).draftEdits,normalizeDraftEdits(saved.draftEdits||[]),video)};
  }
  const transcript=normalizeTranscript(data,video.durationMs,video.fps);
  const saved=state.transcripts?.[video.id]??null;
  const waits=newFile===null&&video.announced;
  const previous=video.incoming?.transcript??(video.fingerprint?null:saved);
  if(waits&&!Object.hasOwn(data,'draftEdits')&&sameWords(previous,transcript)&&JSON.stringify(previous?.cuts||[])===JSON.stringify(transcript.cuts))transcript.draftEdits=structuredClone(previous?.draftEdits||[]);
  const repeated=sameWords(saved,transcript)&&JSON.stringify(saved?.cuts||[])===JSON.stringify(transcript.cuts)&&JSON.stringify(saved?.draftEdits||[])===JSON.stringify(transcript.draftEdits);
  if(waits&&(video.incoming||video.fingerprint||!repeated)){
    const keepRanges=transcript.keepRanges??(video.incoming??video).keepRanges;
    if(video.incoming&&JSON.stringify(video.incoming)!==JSON.stringify({transcript,keepRanges})){
      // A different waiting payload is another render even when its length and source mapping are unchanged.
      applyRender(state,video.id,{},{newFile:true,stamp:video.announced});announceRender(state,video,stamp??new Date().toISOString());
    }
    video.incoming={transcript,keepRanges};return transcript;
  }
  if(newFile){applyRender(state,video.id,{keepRanges:transcript.keepRanges},{newFile,stamp,transcript});return transcript;}
  const kept=!waits&&keepCuts(state,saved,transcript,data,video);
  // keptCuts: the cuts that are the reviewed version's. Words that turn out to be a new render's lose those not changed since.
  const outgoing=video.outgoing??(newFile===null&&(kept||JSON.stringify(saved)!==JSON.stringify(transcript))?{transcript:saved,keepRanges:video.keepRanges,...(kept?{keptCuts:transcript.draftEdits.map(cutPlace)}:{})}:undefined);
  applyRender(state,video.id,{keepRanges:transcript.keepRanges},{newFile:false,stamp});
  if(outgoing&&!waits)video.outgoing=outgoing;
  (state.transcripts||(state.transcripts={}))[video.id]=transcript;return transcript;
}
/** The cut list of a save, applied to the newest cuts (now). draftEditsWas is the list the save started from; a page from
 *  before that field sends none, and replaces the list. */
function onNewestCuts(data,sent,now,video,was=data.draftEditsWas&&normalizeDraftEdits(data.draftEditsWas)){
  if(!was)return sent;
  const merged=mergeCuts(was,sent,now,video.durationMs,video.fps);
  if(!merged)throw Error(RULES.messages.cutsChanged);
  return normalizeDraftEdits(merged);
}
/** Whether a save of preview cuts whose answer was lost is in this transcript, also when others were saved since. */
export function landedCuts(data,saved,video){
  const list=edits=>normalizeDraftEdits(edits??[]),now=list(saved.draftEdits),there=JSON.stringify(now);
  if(!data.draftEditsWas)return JSON.stringify(list(data.draftEdits))===there;
  return JSON.stringify(mergeCuts(list(data.draftEditsWas),list(data.draftEdits),now,video.durationMs,video.fps))===there;
}
/** Words sent again for the same render and mapping keep the reviewer's cuts. draftEdits next to them may add cuts, and
 *  may only change or clear saved ones when draftEditsWas says which cuts it replaces: a cut undone since stays undone.
 *  The first words of a new render that had the earlier ones until now (carried) leave the cuts of that version there. True when saved cuts stay. */
function keepCuts(state,saved,transcript,data,video){
  const mapping=t=>JSON.stringify(t.keepRanges??video.keepRanges??null);
  if(!saved||mapping(saved)!==mapping(transcript))return false;
  let own=normalizeDraftEdits(saved.draftEdits||[]);const onWords=edits=>cutsOnWords(edits,saved.words,transcript.words);
  if(data.draftEdits!=null&&data.draftEditsWas){
    transcript.draftEdits=onNewestCuts(data,transcript.draftEdits,onWords(own),video,onWords(normalizeDraftEdits(data.draftEditsWas)));return false;
  }
  if(saved.carried&&!sameWords(saved,{...transcript,keepRanges:saved.keepRanges})){
    const list=versionsOf(state.videos,video.id),older=state.transcripts[list[list.indexOf(video)+1]?.id];
    const there=new Set(normalizeDraftEdits(older?.draftEdits||[]).map(e=>JSON.stringify(e)));own=own.filter(e=>!there.has(JSON.stringify(e)));
  }
  const now=onWords(own);if(!now.length)return false;
  if(data.draftEdits==null){transcript.draftEdits=now;return true;}
  if(!now.every(e=>transcript.draftEdits.some(x=>JSON.stringify(x)===JSON.stringify(e))))throw Error(RULES.messages.cutsKept);
  return false;
}
/** The same cuts on corrected words of the same render: a cut keeps its times, and holds the words spoken in them. */
function cutsOnWords(edits,before,words){
  const times=list=>new Map(list.map(w=>[w.id,`${w.startMs} ${w.endMs}`])),was=times(before),now=times(words);
  const fit=e=>({...e,wordIds:e.wordIds.every(id=>now.has(id)&&now.get(id)===was.get(id))?e.wordIds
    :words.filter(w=>{const middle=(w.startMs+w.endMs)/2;return middle>=e.startMs&&middle<e.endMs;}).map(w=>w.id),...(e.takenIn?{takenIn:e.takenIn.map(fit)}:{})});
  return edits.map(fit);
}
/** True when the saved transcript has the words (ids, text and times) and the source mapping transcript was made on,
 *  as review_store.same_words checks it. */
export function sameWords(saved,transcript){
  const words=t=>Array.isArray(t?.words)?JSON.stringify([t.words.map(w=>[w?.id,w?.text,w?.startMs,w?.endMs]),t.keepRanges??null]):null;
  return words(saved)!==null&&words(saved)===words(transcript);
}

// Removed source ranges use the recording clock; preview cuts use the review clock.
export function originalOmissions(transcript,video){
  if(!transcript?.original||!video?.keepRanges?.length)return [];
  const original=transcript.original,keptIds=new Set(transcript.words.map(w=>w.id)),ranges=[];
  for(const [a,b] of [...video.keepRanges].sort((x,y)=>x[0]-y[0])){const start=a/video.fps*1000,end=b/video.fps*1000,last=ranges.at(-1);if(last&&start<=last[1])last[1]=Math.max(last[1],end);else ranges.push([start,end]);}
  let at=0;const gaps=[];for(const [a,b] of ranges){if(a-at>=100)gaps.push([at,a]);at=Math.max(at,b);}if(original.durationMs-at>=100)gaps.push([at,original.durationMs]);
  if(!gaps.length)return [];
  const rawById=new Map(),byGap=gaps.map(()=>[]);
  for(const word of original.words){
    rawById.set(word.id,word);
    if(keptIds.has(word.id))continue;
    // Find the first gap this word can overlap, even if it spans several cuts.
    let low=0,high=gaps.length;
    while(low<high){
      const mid=(low+high)>>1;
      if(word.startMs<gaps[mid][1])high=mid;else low=mid+1;
    }
    if(low<gaps.length&&word.endMs>gaps[low][0])byGap[low].push(word);
  }
  let cursor=0;
  const used=new Set();
  return gaps.map(([startMs,endMs],index)=>{
    const words=byGap[index].filter(w=>!used.has(w.id));
    words.forEach(w=>used.add(w.id));
    // Gap ends increase. A skipped word cannot qualify later, even in a reordered edit.
    while(cursor<transcript.words.length){
      const w=transcript.words[cursor];
      if((w.sourceStartMs??rawById.get(w.id)?.startMs??Infinity)>=endMs-.5)break;
      cursor++;
    }
    const next=transcript.words[cursor];
    return {id:'source-gap-'+index,sourceStartMs:Math.round(startMs),sourceEndMs:Math.round(endMs),words,beforeWordId:next?.id??null,atMs:reviewMsAt(startMs*video.fps/1000,video.keepRanges,video.fps,video.durationMs)};
  });
}

export function activeWordIndex(words,ms){
  let low=0,high=words.length-1,best=-1;
  while(low<=high){const mid=(low+high)>>1;if(words[mid].startMs<=ms){best=mid;low=mid+1;}else high=mid-1;}
  return best>=0&&ms<words[best].endMs?best:-1;
}

/** The words a request is about: those overlapping a span, or the word being spoken at one frame. */
export function wordsInSpan(words,startMs,endMs){
  const hit=endMs==null?words.filter(w=>w.startMs<=startMs&&startMs<w.endMs):words.filter(w=>w.startMs<endMs&&w.endMs>startMs);
  if(!hit.length)return {wordIds:[]};
  return {quote:hit.map(w=>w.text).join(' ').slice(0,3000),firstWordId:hit[0].id,lastWordId:hit.at(-1).id,wordIds:hit.map(w=>w.id)};
}
export function wordSelection(words,a,b=a){
  const selected=words.slice(Math.min(a,b),Math.max(a,b)+1);
  if(!selected.length)throw Error('Select a word or phrase first.');
  return {startMs:selected[0].startMs,endMs:Math.max(selected[0].startMs+1,selected.at(-1).endMs),
    quote:selected.map(w=>w.text).join(' '),firstWordId:selected[0].id,lastWordId:selected.at(-1).id};
}

export function searchLibrary(videos,transcripts,query=''){
  const term=query.trim().toLowerCase().slice(0,200),results=[];
  for(const video of videos){
    const words=transcripts[video.id]?.words||[],text=words.map(w=>w.text).join(' '),position=term?text.toLowerCase().indexOf(term):-1;
    let atMs=null,snippet='';
    if(position>=0){let offset=0,index=0;while(index<words.length-1&&offset+words[index].text.length<=position){offset+=words[index].text.length+1;index++;}atMs=words[index].startMs;snippet=words.slice(Math.max(0,index-3),Math.min(words.length,index+11)).map(w=>w.text).join(' ');}
    if(!term||`${video.title} ${video.label} ${video.fileName||''}`.toLowerCase().includes(term)||position>=0)
      results.push({id:video.id,title:video.title,label:video.label,atMs,snippet});
  }
  return results;
}
