import { openBackend, pickVideoFile, setVideoSource } from './backend.js';
import { RULES, sourceSpans, thread } from './review-core.js';
import { newestVideos, versionNumber, versionsOf } from './versions.js';
import { createTranscriptPanel } from './transcript-panel.js';
import { createLibraryPanel } from './library-panel.js';
import { cutToFile, cutLength } from './cut-core.js';
import { createJoinFade } from './join-fade.js';
import { createCutPlayback } from './cut-playback.js';
import { clock, frame, timecode } from './time-format.js';
import { speedLabel, arrowStep, playerTime, readSettings, saveSettings } from './player-settings.js';
import { createPanels } from './panels.js';
import { spreadPins } from './pin-layout.js';
import { demoBackend, inDemo, pageStorage } from './demo.js';
import { BOXES, giveBack, keptDrafts, newer, sending, typed } from './drafts.js';
import './suite/suite-dropdown.js';

const $=s=>document.querySelector(s), video=$('#video');
let backend=null, videos=[], notes=[], active=null, filter='open', presented=0, explicitTime=null, pinnedStart=null, pinnedEnd=null, lastSnapshot='', toastTimer=null, pendingAdd=null, pendingSeek=null, reloadTimer=null, announceReload=false;
const PLAY='M8 5v14l11-7z', PAUSE='M7 5h4v14H7zM13 5h4v14h-4z', FPS=[23.976,24,25,29.97,30,48,50,59.94,60];

// Time formats (web/time-format.js): full for exports, precise while composing, short in the list.
const short=ms=>clock(ms), precise=ms=>clock(ms,{places:3}), frameOf=ms=>frame(ms,active.fps);
// Player settings (web/player-settings.js): arrow step, time format, and theater, kept in this browser.
let settingsStore=null;try{settingsStore=pageStorage();}catch{} // blocked storage: the defaults apply and nothing is kept
const settings=readSettings(settingsStore);
function parse(s){s=s.trim();if(!s)return null;if(/^\d+(\.\d+)?$/.test(s))return Math.round(Number(s)*1000);const m=s.match(/^(?:(\d+):)?(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?$/);if(!m||Number(m[3])>59||(m[1]&&Number(m[2])>59))throw Error('Use h:mm:ss.mmm, m:ss.mmm or seconds.');return (Number(m[1]||0)*3600+Number(m[2])*60+Number(m[3]))*1000+Number((m[4]||'0').padEnd(3,'0'));}
function ago(iso){const s=(Date.now()-new Date(iso))/1000;if(!(s>=0))return '';if(s<60)return 'Just now';if(s<3600)return Math.floor(s/60)+'m';if(s<86400)return Math.floor(s/3600)+'h';if(s<604800)return Math.floor(s/86400)+'d';return new Date(iso).toLocaleDateString();}
function el(tag,cls,text){const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e;}
function download(name,data){const blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=el('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}

let previewStop=null;
/** Finds a comment by what its save sent, for one whose answer was lost. */
const sameComment=asked=>n=>n.videoId===asked.videoId&&n.createdAt===asked.createdAt&&n.text===asked.text;
/** Saves the words of the text panel's note box. textWas: the text they are based on; when another text is there now, the
 *  comment's own editor shows both. maybe: a text whose save got no answer; when that is there now, it is this person's own. */
async function updateNote(id,text,textWas,maybe,own){
  try{const list=await backend.apply({action:'update',id,text,...(textWas===undefined?{}:{textWas})});setNotes(list);setSaveState(savedLabel());return list.find(n=>n.id===id);}
  catch(error){
    if(error.now!==undefined&&error.now===maybe)return updateNote(id,text,maybe,undefined,own);
    if(error.now===undefined||!showNoteClash(id,text,error.now,own))throw error;return null;
  }
}
const transcriptPanel=createTranscriptPanel({media:video,seek:seekWhenReady,pause:()=>video.pause(),playContext:(start,end)=>{seek(start);previewStop=end;video.play().catch(error=>showToastError(error.message));},showError:showToastError,cutsOn:()=>cutsOn,togglePlay:()=>togglePlay(),agentConnected:async()=>{try{return await backend.agentConnected?.()??null;}catch{return null;}},
  request:async selection=>{if(!active)return;video.pause();const videoId=active.id,createdAt=selection.createdAt??new Date().toISOString();setSaveState('Saving…');try{const list=await backend.apply({action:'add',videoId,...reviewContext(),startMs:selection.startMs,endMs:selection.endMs,text:selection.text,editRequest:selection.editRequest,createdAt});setNotes(list);revealComment('open');setSaveState(savedLabel());return list.findLast(n=>n.videoId===videoId&&n.createdAt===createdAt&&n.text===selection.text);}catch(error){setSaveState('Not saved');if(error.retry)error.asked={videoId,createdAt,text:selection.text};throw error;}},
  updateRequest:updateNote,
  // A note that closed before its words were saved: they wait in the comment's own editor.
  keepNote(own,text,error){
    const note=notes.find(n=>n.id===own.id),kept=strayNotes.find(s=>s.own===own),stray={own,note,text,base:own.was,maybe:own.maybe,message:error.message};if(!note)return;
    if(kept)Object.assign(kept,stray);else strayNotes.push(stray);
    drawNotes();
  },
  landed:async asked=>(await backend.refresh()).some(sameComment(asked)),
  // which: a comment's id, or a description of one that may never have been saved or may be closed already ({id}, or
  // {videoId,createdAt,text}), which is looked up first.
  cancelRequest:async(which,reason)=>{
    let id=which;
    if(typeof which==='object'){
      const list=await backend.refresh(),found=list.find(which.id?n=>n.id===which.id:sameComment(which));
      setNotes(list);if(!found||found.status==='done')return;id=found.id;
    }
    setNotes(await backend.apply({action:'reply',id,author:'you',text:reason?.text||'Undid this preview removal; keep the passage.',status:'done'}));
  }});
const libraryPanel=createLibraryPanel({getBackend:()=>backend,showError:showToastError,
  open:async(id,atMs,discovered)=>{
    if(discovered){await backend.openRender(id,probe);syncVideos();}
    await selectVideo(id);if(atMs!=null&&active?.id===id)seekWhenReady(atMs);},
  add:chooseVideoForBackend,
  remove:async(id,title)=>{if(!confirm(`Remove “${title}” from the library? The recording and review notes are kept in Removed videos.`))return false;await backend.removeVideo(id);await loadNotes();toast('Removed from the library.',()=>restoreLibraryVideo(id));return true;},
  restore:async id=>{await restoreLibraryVideo(id);toast('Video and review notes restored.');}});
async function restoreLibraryVideo(id){await backend.restoreVideo(id);await loadNotes();if(!videos.some(v=>v.id===id))throw Error('Video restored, but review updates are unavailable.');await selectVideo(id);}

// The cuts switch: on plays the removals skipped, off plays the original. The clocks always read the review file's own time.
let cutsOn=true,fadeAvailable=null;try{cutsOn=settingsStore.getItem('techies-review-cuts')!=='off';}catch{} // Storage may be blocked; Cuts on is the usable in-memory default.
const fileAt=ms=>cutToFile(ms,active.durationMs,transcriptPanel.edits());
const cutEnd=()=>cutLength(active.durationMs,transcriptPanel.edits());
function renderCuts(){$('#cutsSwitch').setAttribute('aria-checked',String(cutsOn));$('#cutsState').textContent=cutsOn?'Cuts on':'Cuts off';$('#cutsFade').textContent=cutsOn&&fadeAvailable===false?' · Fades unavailable':'';}
function setCuts(on){cutsOn=on;try{settingsStore.setItem('techies-review-cuts',on?'on':'off');}catch{}renderCuts();} // Blocked storage keeps the selected in-memory setting for this tab.

// Playback
const joinFade=createJoinFade(video,available=>{fadeAvailable=available;renderCuts();}),cutPlayback=createCutPlayback({video,removals:()=>transcriptPanel.removals(),fps:()=>active?.fps||30,fade:joinFade});
function clamp(ms){return Math.max(0,Math.min(active.durationMs,ms));}
function currentMs(){return explicitTime??Math.round((video.paused||!panels.isOnScreen('video')?video.currentTime:presented)*1000);}
function shownTime(ms){return playerTime(ms,{format:settings.time,fps:active.fps,durationMs:active.durationMs});}
function renderTime(){if(!active)return;const ms=currentMs(),shown=shownTime(ms);$('#currentTime').textContent=shown.current;$('#frameInfo').textContent=shown.info;$('#seek').value=ms/1000;$('#playIcon').setAttribute('d',video.paused?PLAY:PAUSE);$('#play').setAttribute('aria-label',video.paused?'Play':'Pause');renderStamp();highlightActive(ms);transcriptPanel.tick(ms,!video.paused);}
function enforcePreview(){if(video.paused)return;cutPlayback.tick();if(previewStop!==null&&video.currentTime*1000>=previewStop){video.pause();previewStop=null;}}
function frameCallback(now,metadata){enforcePreview();presented=metadata.mediaTime;if(!video.paused)explicitTime=null;renderTime();video.requestVideoFrameCallback(frameCallback);}
if(video.requestVideoFrameCallback)video.requestVideoFrameCallback(frameCallback);
video.addEventListener('timeupdate',()=>{enforcePreview();if(!video.requestVideoFrameCallback)presented=video.currentTime;renderTime();});
video.addEventListener('play',()=>{joinFade.prepare();explicitTime=null;$('#bigPlay').hidden=true;renderTime();});video.addEventListener('pause',renderTime);
// A hidden video may stop delivering video-frame callbacks while its audio keeps playing.
let readingClock=null;
function startReadingClock(){if(readingClock!==null||video.paused)return;const tick=()=>{readingClock=null;if(video.paused)return;if(!panels.isOnScreen('video')){enforcePreview();renderTime();}readingClock=requestAnimationFrame(tick);};readingClock=requestAnimationFrame(tick);}
video.addEventListener('play',startReadingClock);
video.addEventListener('pause',()=>{if(readingClock!==null)cancelAnimationFrame(readingClock);readingClock=null;});
// The panels (web/panels.js). While the Video panel is off screen, the reading clock above keeps the words with the sound.
const panels=createPanels({dock:$('#dock'),menu:$('#panelsMenu'),menuButton:$('#panelsBtn'),reset:$('#resetLayout'),storage:settingsStore,
  leaveTheater:()=>{settings.theater=false;applySettings();},
  onChange:()=>{startReadingClock();transcriptPanel.reflow();},
  onMove:()=>{transcriptPanel.placeBar();placeOpenMenus();}});
video.addEventListener('loadedmetadata',()=>{$('#loading').style.display='none';if(!syncDuration())return;transcriptPanel.mediaReady(active);renderTime();if(announceReload){announceReload=false;toast(`Loaded the new render of ${active.title}.`);}if(pendingSeek!==null){const ms=pendingSeek;pendingSeek=null;seek(ms);}});
video.addEventListener('pause',()=>reportView());video.addEventListener('seeked',()=>reportView());
// A file replaced on disk stops playing; reloadIfChanged then picks up the new render.
video.addEventListener('error',()=>{if(!video.getAttribute('src'))return;$('#loading').style.display='grid';$('#loading').textContent=backend?.mode==='local'?'Could not load this video. Check that the original file is still available.':'This browser cannot play this file. Try Chrome or Edge, or an MP4 (H.264) export.';clearTimeout(reloadTimer);reloadTimer=setTimeout(()=>reloadIfChanged().catch(()=>{}),3000);});
function renderDuration(){$('#duration').textContent=shownTime(0).duration;$('#seek').max=active.durationMs/1000;}
// An older local file must never overwrite the new render's declared cut/map.
let wrongLength=null;
function syncDuration(){const ms=Math.round(video.duration*1000);if(!active||!isFinite(ms))return false;if(Math.abs(ms-active.durationMs)<=Math.max(60,1000/active.fps))return true;
  video.pause();video.removeAttribute('src');video.load();
  if(backend.mode==='local'){
    const id=active.id;
    wrongLength=mediaStamp(active);
    gate('The video length has changed',`The video on disk is ${short(ms)}. This review expects ${short(active.durationMs)}. Your transcript and comments are kept.`,'Try again',async()=>{
      try{
        await backend.refresh();
        syncVideos();
        if(active?.id!==id)return;
        const media=await backend.media(active);
        if(active?.id===id)play(media.url);
      }catch(error){if(active?.id===id)showToastError(error.message);}
    });
    return false;
  }
  gate('Choose the updated video',`This file is ${short(ms)}, while this review is ${short(active.durationMs)}. Choose the updated render of ${active.fileName||'the video file'}; your transcript and comments are kept.`,'Choose updated video…',()=>attachFile(active));return false;}
function seekWhenReady(ms){if(video.readyState>=1)seek(ms);else pendingSeek=ms;}
function seek(ms,snap=false){if(!active)return;previewStop=null;video.pause();$('#bigPlay').hidden=true;ms=clamp(ms);if(snap)ms=frame(ms,active.fps)*1000/active.fps;explicitTime=Math.round(ms);video.currentTime=ms/1000;renderTime();}
function step(direction){seek((frameOf(currentMs())+direction)*1000/active.fps);}
function arrow(direction){seek(arrowStep(currentMs(),direction,{mode:settings.arrows,fps:active.fps}));}
function jumpBy(ms){seek(currentMs()+ms);}
async function togglePlay(){if(!video.getAttribute('src'))return;previewStop=null;try{if(video.paused){const ms=video.currentTime*1000,next=transcriptPanel.skip(ms);if(next!==ms)video.currentTime=next/1000;await video.play();}else video.pause();}catch(e){showError(e.message);}}
async function playWholeCut(){if(!active||!video.getAttribute('src'))return;if(cutEnd()<=0){showToastError('Everything is removed, so there is no cut to play. Restore a passage first.');return;}setCuts(true);transcriptPanel.showCut();seek(fileAt(0));try{await video.play();}catch(e){showError(e.message);}}

// Composer: the comment is pinned to the playhead unless a start or range has been set.
const startMs=()=>pinnedStart??currentMs();
const draftLabels=$('#draftLabels'),labelFilter=$('#labelFilter');
for(const label of RULES.labels)labelFilter.add(new Option(label,label));
labelFilter.onchange=()=>setFilter(filter);
function labelOptions(group,labels){
  for(const label of RULES.labels){
    const button=el('button',null,label);
    button.type='button';
    button.setAttribute('aria-label',label);
    button.setAttribute('aria-pressed',String(labels.includes(label)));
    button.onclick=()=>button.setAttribute('aria-pressed',String(button.getAttribute('aria-pressed')!=='true'));
    group.append(button);
  }
}
function pressLabels(group,labels){for(const button of group.children)button.setAttribute('aria-pressed',String(labels.includes(button.textContent)));}
function chosenLabels(group){return [...group.querySelectorAll('[aria-pressed=true]')].map(button=>button.textContent);}
labelOptions(draftLabels,[]);
function renderStamp(){
  const editor=$('#rangeEditor');
  $('#stamp').setAttribute('aria-expanded',String(!editor.hidden));
  $('#stamp').disabled=!active;
  if(!active)return;
  const start=startMs();
  $('#stamp').textContent=pinnedEnd!==null?`${precise(start)} – ${precise(pinnedEnd)}`:precise(start);
  $('#clearRange').hidden=pinnedStart===null&&pinnedEnd===null;
  if(!editor.hidden&&!editor.contains(document.activeElement)){$('#noteStart').value=precise(start);$('#noteEnd').value=pinnedEnd===null?'':precise(pinnedEnd);}
}
function openComposer(){if(!active)return;panels.show('comments');video.pause();$('#composer').classList.add('open');$('#noteText').focus();renderStamp();}
// What the composer keeps besides its boxes. sent: the words on their way to the store. tried: the stamp of a try that
// got no answer, so the next one is the same comment. lost: such words, now joined with newer ones. timeChosen: a time was set after the words were sent. kept: the
// words, labels and time of a video version that is not open now; they come back with it.
const newComposer=()=>({sent:null,tried:null,timeChosen:false,kept:null}),composers=new Map();
let composer=newComposer();
function pin(start,end){composer.timeChosen||=start!==null||pinnedStart!==null;pinnedStart=start;pinnedEnd=end;}
/** Words, labels or a time for a comment that is not saved. */
const composerHolds=()=>!!composer.sent||!!$('#noteText').value.trim()||!!chosenLabels(draftLabels).length||pinnedStart!==null;
const inComposer=()=>({text:$('#noteText').value,labels:chosenLabels(draftLabels),start:pinnedStart,end:pinnedEnd,ranged:!$('#rangeEditor').hidden,leftAt:currentMs(),file:JSON.stringify(reviewStamp(active)),error:$('#error').textContent});
function keepComposer(){
  if(!active)return;
  if(!composerHolds()){composers.delete(active.id);return;}
  composer.kept=inComposer();composers.set(active.id,composer);
}
function showComposer(){
  const own=composers.get(active.id);resetComposer();
  if(!own)return;
  composer=own;composers.set(active.id,own);
  const {text,labels,start,end,ranged,leftAt,file,error}=own.kept;own.kept=null;
  $('#noteText').value=text;
  pressLabels(draftLabels,labels);
  // A time chosen on another render does not fit this one.
  if(file===JSON.stringify(reviewStamp(active))){pinnedStart=start??(text.trim()?leftAt:null);pinnedEnd=end;$('#rangeEditor').hidden=!ranged;}
  $('#composer').classList.toggle('open',!!text.trim()||!!labels.length||pinnedStart!==null);
  autosize();updateSend();showError(error);renderStamp();
}
/** The comment is saved: only what was sent leaves its box. */
function composerSaved(own,videoId){
  const {sent,timeChosen,kept}=own,rest=labels=>labels.filter(label=>!sent.labels.includes(label));
  Object.assign(own,{sent:null,tried:null,lost:null});
  if(own!==composer){
    Object.assign(kept,{text:newer(sent,kept.text),labels:rest(kept.labels),error:''},timeChosen?{}:{start:null,end:null,ranged:false});
    if(!kept.text.trim()&&!kept.labels.length&&kept.start===null)composers.delete(videoId);
    return;
  }
  const box=$('#noteText'),text=newer(sent,box.value),labels=rest(chosenLabels(draftLabels));
  if(!text.trim()&&!labels.length&&!timeChosen){resetComposer();box.blur();return;}
  leaveNewer(box,text);
  pressLabels(draftLabels,labels);
  if(!timeChosen){pinnedStart=pinnedEnd=null;$('#rangeEditor').hidden=true;}
  autosize();renderStamp();
}
// lost.asked describes a comment, lost.replyId a reply. Both can be kept for a reload of the page.
const isLost=({asked,replyId})=>asked?sameComment(asked):n=>!!n.replies?.some(r=>r.id===replyId);
/** Words whose save may have landed, joined with newer ones by giveBack: when they did land, only the newer ones are sent. */
async function withoutLanded(own,value){
  const {lost}=own;if(!lost||!value.startsWith(lost.value+'\n'))return value;
  return (await backend.refresh()).some(isLost(lost))?value.slice(lost.value.length+1):value;
}
/** The comment is not saved: its words, and the moment they are about, stay for the next try. */
function composerRefused(own,{message,unsure},videoId){
  const {sent,timeChosen,kept}=own,typedNow=own===composer?$('#noteText').value:kept.text;own.sent=null;
  if(unsure&&giveBack(sent,typedNow)!==typedNow)own.lost={value:sent.value,asked:{videoId,createdAt:own.tried.createdAt,text:sent.text}};
  if(own!==composer){Object.assign(kept,{text:giveBack(sent,kept.text),error:message},timeChosen?{}:{start:sent.start,end:sent.end});if(message)showToastError(message);return;}
  $('#noteText').value=giveBack(sent,$('#noteText').value);$('#composer').classList.add('open');
  if(!timeChosen&&sent.file===JSON.stringify(reviewStamp(active))){pinnedStart=sent.start;pinnedEnd=sent.end;}
  autosize();renderStamp();showError(message);
}
/** Puts the words typed since a save back in the box, with the caret or selection where it was. */
function leaveNewer(box,text){const gone=box.value.length-text.length,at=[box.selectionStart,box.selectionEnd].map(n=>Math.max(0,n-gone));box.value=text;if(document.activeElement===box)box.setSelectionRange(...at);}
/** Empties the box. It is on only while a video is open, so every word in it belongs to one. */
function resetComposer(){
  $('#composer').inert=!active;
  composer=newComposer();if(active)composers.delete(active.id);
  pressLabels(draftLabels,[]);
  $('#noteText').value='';pinnedStart=pinnedEnd=null;$('#rangeEditor').hidden=true;$('#composer').classList.remove('open');autosize();updateSend();showError('');renderStamp();}
function autosize(){const t=$('#noteText');t.style.height='auto';t.style.height=Math.min(t.scrollHeight,200)+'px';}
function updateSend(){const off=!!composer.sent||!active||!$('#noteText').value.trim();$('#saveNote').disabled=off;$('#askAgentNote').disabled=off;}
function markStart(){video.pause();const ms=currentMs();pin(ms,pinnedEnd!==null&&pinnedEnd<=ms?null:pinnedEnd);renderStamp();toast(`Start set at ${precise(pinnedStart)} · press O to set the end`);}
function markEnd(){video.pause();const ms=currentMs();if(pinnedStart===null||ms<=pinnedStart){showToastError('Set the start with I first, then move past it and press O.');return;}pin(pinnedStart,ms);renderStamp();openComposer();}
function readRangeEditor(){const start=parse($('#noteStart').value),end=parse($('#noteEnd').value);if(start===null||start<0||start>active.durationMs)throw Error('Start must be inside the video.');if(end!==null&&(end<=start||end>active.durationMs))throw Error('End must be after the start and inside the video.');pin(start,end);}
async function submit(e,askAgent=false){
  e?.preventDefault();
  const own=composer,videoId=active?.id;
  if(own.sent||!active)return;
  const value=$('#noteText').value,text=value.trim(),labels=chosenLabels(draftLabels),chosen=transcriptPanel.selection;
  if(!text)return;
  try{
    showError('');
    if(!$('#rangeEditor').hidden)readRangeEditor();
    const start=startMs(),end=pinnedEnd,editRequest=askAgent?transcriptPanel.changeContext(start,end):null;
    // The same comment sent again after a lost answer keeps its stamp, so the store saves it once.
    const same=JSON.stringify([text,labels,start,end,editRequest]);
    if(own.tried?.same!==same)own.tried={same,createdAt:new Date().toISOString()};
    own.sent={...sending(value),labels,start,end,file:JSON.stringify(reviewStamp(active))};own.timeChosen=false;
    updateSend();setSaveState('Saving…');
    own.sent.text=(await withoutLanded(own,value)).trim();
    const list=await backend.apply({action:'add',videoId,...reviewContext(),startMs:start,endMs:end,text:own.sent.text,labels,editRequest,createdAt:own.tried.createdAt});
    composerSaved(own,videoId);setNotes(list);setSaveState(savedLabel());
    if(active?.id===videoId){revealComment('open',labels);if(transcriptPanel.selection===chosen&&!transcriptPanel.hasNote)transcriptPanel.reset();}
  }catch(err){if(own.sent)composerRefused(own,err,videoId);else showError(err.message);setSaveState('Not saved');}
  finally{updateSend();}
}

// Comments
function showError(text){$('#error').textContent=text;}
function setSaveState(text){keepDraftsSoon();$('#saveState').textContent=text;}
const SAVED={local:'Saved on this computer',browser:'Saved in this browser',demo:'Saved in this tab'},savedLabel=()=>SAVED[backend.mode];
function setNotes(list){notes=list;lastSnapshot=JSON.stringify(list);drawNotes();}
function mine(){return active?notes.filter(n=>n.videoId===active.id).sort((a,b)=>a.startMs-b.startMs):[];}
const markerMenu=el('div','menu player-menu');markerMenu.id='markerMenu';markerMenu.hidden=true;$('#dock').append(markerMenu);
function openMarkerMenu(event,pin){
  for(const old of document.querySelectorAll('[aria-controls="markerMenu"]'))old.removeAttribute('aria-controls');
  pin.setAttribute('aria-controls','markerMenu');pin.setAttribute('aria-expanded','false');
  markerMenu.replaceChildren(...pin.groupMembers.map(member=>{
    const note=member.reviewComment,button=el('button',null,(note.author===RULES.agentAuthor?'AI':'Lex')+' · '+short(note.startMs)+' · '+note.text.slice(0,200));
    button.onclick=()=>{const keyboard=document.activeElement===button;toggleMenu(markerMenu,false);focusNote(note);if(keyboard){const pins=[...$('#pins').children],current=pins.find(other=>other.groupMembers?.some(member=>member.reviewComment.id===note.id))??pins.find(other=>other.reviewComment?.id===note.id);current?.focus({preventScroll:true});}};return button;
  }));
  openPlayerMenu(event,markerMenu);if(!markerMenu.hidden)markerMenu.querySelector('button').focus();
}
new ResizeObserver(()=>spreadPins($('#pins'))).observe($('#pins'));
function drawPins(all){
  const pins=$('#pins'),scale=active.durationMs;
  markerMenu.hidden=true;pins.replaceChildren();
  if(!(scale>0))return;
  for(const n of all){
    const pin=el('button','pin'),author=n.author===RULES.agentAuthor?'AI':'Lex';
    pin.classList.toggle('done',n.status==='done');
    pin.dataset.frame=frameOf(n.startMs);
    pin.style.setProperty('--at',`${n.startMs/scale*100}%`);
    if(n.endMs!=null){
      pin.classList.add('range');
      pin.style.insetInlineEnd=`${(scale-n.endMs)/scale*100}%`;
    }
    pin.setAttribute('aria-label','Jump to '+author+' comment at '+short(n.startMs));
    const tip=el('span','pin-tip');
    tip.append(el('b',null,author+' · '+short(n.startMs)),document.createTextNode(' '+n.text));
    pin.append(el('span','pin-author',author==='AI'?'AI':'L'),tip);
    pin.reviewComment=n;pin.onclick=event=>pin.groupMembers?openMarkerMenu(event,pin):focusNote(n);
    pins.append(pin);
  }
  spreadPins(pins);
}
/** Puts these nodes in a box. One that is there already is not taken out: that would close a phone's keyboard. */
function arrange(box,nodes){
  for(const old of [...box.childNodes])if(!nodes.includes(old))old.remove();
  let next=box.firstChild;
  for(const node of nodes)if(node===next)next=next.nextSibling;else box.insertBefore(node,next);
}
/** Draws the list again. The card of an open editor stays on the page, and the box that has the focus stays at its height. */
function drawNotes(){
  const list=$('#comments'),held=list.contains(document.activeElement)&&document.activeElement,scroll=list.scrollTop,top=held&&held.getBoundingClientRect().top;
  arrange(list,listNodes());if(active)highlightActive(currentMs());
  if(!held||!held.isConnected||held.disabled)return;
  if(document.activeElement!==held)held.focus({preventScroll:true});
  list.scrollTop=scroll;list.scrollTop+=held.getBoundingClientRect().top-top;
}
function listNodes(){placeStrayNotes();$('#pins').replaceChildren();
  if(!active){$('#count').textContent='0';$('#countLabel').textContent='comments';return [];}
  const all=mine(),label=labelFilter.value;
  const listed=all.filter(n=>n.status===filter&&(!label||n.labels?.includes(label)));
  // An open editor stays in sight, whatever the filters say and also when another tab deleted their comment.
  const shown=[...all,...[...editors.values()].filter(d=>d.note.videoId===active.id&&!notes.some(n=>n.id===d.id)).map(d=>d.note)].filter(n=>listed.includes(n)||editors.has(n.id));
  $('#count').textContent=listed.length;
  $('#countLabel').textContent=listed.length===1?'comment':'comments';
  drawPins(all);
  if(!shown.length&&label)return [el('div','empty','No '+label+' comments')];
  if(!shown.length){const e=el('div','empty');const art=el('div','empty-art');art.append(el('span'),el('span'));e.append(art,el('strong',null,filter==='done'?'Nothing resolved yet':'No comments… yet'));const hint=el('p');if(filter==='done')hint.textContent='Comments you or the AI resolve show up here.';else hint.append('Hit ',el('kbd',null,'C'),' to comment on the current frame.');e.append(hint);return [e];}
  return shown.map(card);}
const WHO={you:['Y','You',''],ai:['AI','AI editor',' ai']};
function person(author){const [initials,name,cls]=WHO[author]||WHO.you;return [el('span','avatar'+cls,initials),name];}
// The small editors in the list, by comment id: an edit, a reply or the labels. Each keeps its own box while the list is
// drawn again, and one with words that are not saved stays until the person saves or cancels it, also behind another video.
const editors=new Map();
const sameLabels=(a,b)=>String([...a].sort())===String([...b].sort());
const hasWords=d=>!!d&&(!!d.sent||(d.mode==='reply'?!!d.box.value.trim():d.mode==='edit'?d.box.value!==d.base:!sameLabels(chosenLabels(d.options),d.labelsWere)));
/** Closes the editors that hold no words or choices of the person's own. */
function closeIdle(){for(const d of editors.values())if(!hasWords(d))editors.delete(d.id);}
function makeEditor(n,mode){
  const d={id:n.id,note:n,mode,base:n.text,labelsWere:n.labels??[],sent:null,tried:null,save:el('button','primary small',mode==='reply'?'Reply':'Save'),cancel:el('button','link','Cancel'),error:el('p','edit-error')};
  const row=el('div','edit-row');row.append(d.cancel,d.save);d.error.setAttribute('role','alert');
  d.save.onclick=e=>saveEditor(d,!e.detail);
  d.cancel.onclick=e=>{closeEditor(d);if(mode==='labels'&&!e.detail)focusLabels(d.id);};
  if(mode==='labels'){
    d.options=el('div','label-options');labelOptions(d.options,d.labelsWere);
    d.options.onkeydown=row.onkeydown=e=>{if(e.key==='Escape'){e.preventDefault();d.cancel.click();}};
    d.nodes=[d.options,row,d.error];
  }else{
    d.box=el('textarea','edit-box');d.box.value=mode==='edit'?n.text:'';d.box.rows=mode==='edit'?3:2;d.box.placeholder=mode==='edit'?'':'Reply…';d.box.setAttribute('aria-label',mode==='edit'?'Your words':'Reply');
    d.box.oninput=()=>{typed(d.sent,d.box.value);backend.typing?.(d.id);};
    d.box.onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();saveEditor(d);}if(e.key==='Escape')closeEditor(d);};
    d.nodes=[d.box,d.error,row];
  }
  return d;
}
function openEditor(n,mode){
  closeIdle();const d=makeEditor(n,mode);editors.set(n.id,d);drawNotes();
  if(d.options)d.options.querySelector('button').focus();
  else setTimeout(()=>{d.box.focus();d.box.setSelectionRange(d.box.value.length,d.box.value.length);});
}
async function saveEditor(d,keyboard=false){
  const text=d.box?.value.trim(),labels=d.options&&chosenLabels(d.options);
  if(d.sent||d.box&&!text)return;
  let cmd;
  if(d.mode==='edit')cmd={action:'update',id:d.id,text,textWas:d.base};
  else if(labels)cmd={action:'update',id:d.id,labels,labelsWere:d.labelsWere};
  else{
    // The same reply sent again after a lost answer keeps its id, so the store saves it once.
    if(d.tried?.text!==text)d.tried={text,replyId:crypto.randomUUID()};
    cmd={action:'reply',id:d.id,...d.tried};
  }
  const held=document.activeElement===d.save;
  d.sent=sending(d.box?.value??'');d.save.disabled=true;d.error.textContent='';setSaveState('Saving…');
  let list;
  try{if(cmd.replyId)cmd.text=(await withoutLanded(d,d.box.value)).trim();list=await backend.apply(cmd);}
  catch(error){editorRefused(d,error,text);if(held&&document.activeElement===document.body)d.save.focus({preventScroll:true});return;}
  editorSaved(d,text,labels);
  setNotes(list);setSaveState(savedLabel());
  if(keyboard&&labels)focusLabels(d.id);
}
/** Saved: the editor closes, unless more was typed or chosen in the meantime. */
function editorSaved(d,text,labels){
  const {sent}=d;d.sent=null;d.save.disabled=false;
  if(editors.get(d.id)!==d)return; // cancelled while it was saving
  const left=d.mode==='reply'?newer(sent,d.box.value):'';
  if(left.trim()){d.tried=d.lost=null;leaveNewer(d.box,left);}
  else if(d.mode==='edit'&&d.box.value!==sent.value){d.base=text;endClash(d);}
  else if(labels&&String(chosenLabels(d.options))!==String(labels))d.labelsWere=labels;
  else editors.delete(d.id);
}
function editorRefused(d,error,text){
  const {sent}=d;d.sent=null;d.save.disabled=false;setSaveState('Not saved');
  if(d.mode==='reply'){
    const back=giveBack(sent,d.box.value),{replyId}=d.tried;
    if(error.unsure&&back!==d.box.value)d.lost={value:sent.value,replyId};
    d.box.value=back;
  }
  // The text that is there now may be this person's own, from a try whose answer was lost.
  if(error.now!==undefined&&error.now===d.maybe){d.base=error.now;d.maybe=undefined;return void saveEditor(d);}
  if(error.unsure)d.maybe=text;
  if(error.now!==undefined&&editors.get(d.id)===d){showClash(d,error.now);return;}
  d.error.textContent=error.message;
  if(!d.error.isConnected)showToastError(error.message);
}
/** Someone else saved this comment since the edit began: both texts show, and the person chooses. */
function showClash(d,now){
  d.base=now;d.clash??=el('div','clash');
  const said=el('p','edit-error',RULES.messages.textChanged);said.setAttribute('role','alert');
  d.clash.replaceChildren(said,el('b',null,'Saved now'),Object.assign(el('p','saved-now',now),{tabIndex:0}),el('b',null,'Your words'));
  if(d.nodes[0]!==d.clash)d.nodes.unshift(d.clash);
  d.save.textContent='Save your words';d.cancel.textContent='Keep the saved text';d.error.textContent='';
  drawNotes();d.clash.scrollIntoView({block:'nearest'}); // On a phone the list is low, and the saved text sits above the box.
  loadNotes().catch(()=>{}); // The next refresh shows its own failure.
}
function endClash(d){if(d.nodes[0]!==d.clash)return;d.nodes.shift();d.save.textContent='Save';d.cancel.textContent='Cancel';}
/** The transcript's note box edits a comment too. Its words go to that comment's editor, next to the text saved now. */
function showNoteClash(id,text,now,own){
  const n=notes.find(x=>x.id===id),open=editors.get(id),before=open?.fromNote;
  // An editor that holds other words keeps them. The note keeps its own, and passes them on when it closes (keepNote).
  if(!n||hasWords(open)&&!(open.mode==='edit'&&(open.box.value===text||before?.own===own&&before.text===open.box.value)))return false;
  const d=open?.mode==='edit'?open:makeEditor(n,'edit');
  d.box.value=text;d.fromNote={own,text};
  editors.set(id,d);panels.show('comments');revealComment(n.status,n.labels);showClash(d,now);return true;
}
// Words from the text panel's note box that could not be saved before the note closed. They go to the comment's own
// editor, one after the other, as soon as no other box with words is open there.
const strayNotes=[];
function placeStrayNotes(){for(const stray of [...strayNotes]){
  const {note,text,base,maybe,message}=stray,id=note.id;
  if(hasWords(editors.get(id)))continue;
  strayNotes.splice(strayNotes.indexOf(stray),1);const d=makeEditor(note,'edit');d.base=base??note.text;d.box.value=text;d.maybe=maybe;d.error.textContent=message;editors.set(id,d);
}}
// Loading the page again brings back what the boxes held (BOXES in drafts.js), for every video version. It is kept in this
// tab only, a moment after each change and when the page goes away. The demo has a place of its own.
const draftsKey=inDemo?'techies-review-demo-drafts':'techies-review-drafts';
const draftStore=keptDrafts((()=>{try{return sessionStorage;}catch{return null;}})(),draftsKey,navigator.locks); // Blocked storage: the words last as long as the page.
let draftsBack=false,draftsTimer=null;
// From the start of the page: what this tab kept, until startWithWords, and the video it had open, until the first video shows.
let keptWords=null,openBefore=null;
function draftsNow(){
  const open=active&&composerHolds()?[[active.id,composer,inComposer()]]:[];
  return {
    comments:[...[...composers].filter(([id])=>id!==active?.id),...open].map(([videoId,{sent,tried,timeChosen,lost,kept},now])=>({videoId,sent,tried,timeChosen,lost,kept:now??kept})),
    editors:[...editors.values()].filter(hasWords).map(({mode,note,base,labelsWere,maybe,tried,lost,sent,box,options,error})=>({mode,note,base,labelsWere,maybe,tried,lost,sent,value:box?.value,labels:options&&chosenLabels(options),error:error.textContent})),
    // An open note's words come back in its comment's own editor, like those of a note that closed.
    notes:[...strayNotes,...transcriptPanel.unsavedNotes.filter(own=>!strayNotes.some(s=>s.own===own)).map(own=>({note:notes.find(n=>n.id===own.id),text:own.typed,base:own.was,maybe:own.flying??own.maybe,message:''}))]
      .filter(({note})=>note).map(({note,text,base,maybe,message})=>({note,text,base,maybe,message})),
    requests:transcriptPanel.requests(),
  };
}
function keepDrafts(){clearTimeout(draftsTimer);draftsTimer=null;if(draftsBack)draftStore.save(draftsNow());}
function keepDraftsSoon(){draftsTimer??=setTimeout(keepDrafts,250);}
/** Runs once, for the first read of the library that works: by the page's start or by a refresh. Says whether this was it. */
function startWithWords(){
  if(!keptWords)return false;
  notes=backend.comments();lastSnapshot=JSON.stringify(notes);
  try{bringDraftsBack(keptWords);}catch{} // Kept by another version of this page: what cannot be read is left out.
  keptWords=null;draftsBack=true;setSaveState(savedLabel());
  return true;
}
/** Puts them back before the first video shows. What was on its way counts as not saved, unless it is there now. */
function bringDraftsBack({comments=[],editors:open=[],notes:closed=[],requests=[]}){
  for(const {videoId,sent,tried,timeChosen,lost,kept} of comments){
    const own={...newComposer(),sent,tried,timeChosen,lost,kept};composers.set(videoId,own);
    if(sent)notes.some(sameComment({videoId,createdAt:tried.createdAt,text:sent.text}))?composerSaved(own,videoId):composerRefused(own,{message:'',unsure:true},videoId);
  }
  const latest=note=>notes.find(n=>n.id===note.id)??note;
  for(const {mode,note,base,labelsWere,maybe,tried,lost,sent,value,labels,error} of open){
    const n=latest(note),d=makeEditor(n,mode);Object.assign(d,{base,labelsWere,maybe:sent&&mode==='edit'?sent.value.trim():maybe,tried,lost});d.error.textContent=error;
    if(mode==='labels'){pressLabels(d.options,labels);if(sameLabels(labels,n.labels??[]))continue;}
    else if(mode==='edit'){d.box.value=value;if(n.text===d.maybe)d.base=n.text;if(value.trim()===n.text)continue;}
    else if(sent&&isLost(tried)(n)){d.box.value=newer(sent,value);d.tried=d.lost=null;}
    else{d.box.value=sent?giveBack(sent,value):value;if(sent&&d.box.value!==value)d.lost={value:sent.value,replyId:tried.replyId};}
    if(hasWords(d))editors.set(n.id,d);
  }
  for(const {note,text,base,maybe,message} of closed){const n=latest(note);if(n.text!==text)strayNotes.push({own:{},note:n,text,base:n.text===maybe?maybe:base,maybe,message});}
  transcriptPanel.bringBack(requests,asked=>notes.some(sameComment(asked)));
}
for(const name of ['input','click','keyup'])document.addEventListener(name,keepDraftsSoon);
addEventListener('pagehide',keepDrafts);document.addEventListener('visibilitychange',()=>{if(document.hidden)keepDrafts();});
/** An editor nobody typed or chose anything in follows what is saved now. */
function followSaved(d,n){
  if(d.mode==='edit'&&!hasWords(d)&&n.text!==d.base)d.box.value=d.base=n.text;
  const labels=n.labels??[];
  if(d.mode==='labels'&&!hasWords(d)&&!sameLabels(labels,d.labelsWere)){
    d.labelsWere=labels;pressLabels(d.options,labels);
  }
}
function card(n){
  const editor=editors.get(n.id);if(editor){editor.note=n;followSaved(editor,n);editor.card??=[el('article'),el('div','comment-main'),el('div','reply-box')];}
  const [c,main,wrap]=editor?.card??[el('article'),el('div','comment-main')],parts=[];c.className='comment'+(n.status==='done'?' done':'');c.dataset.id=n.id;c.dataset.start=n.startMs;c.dataset.end=n.endMs??n.startMs;const author=n.author||'you',[avatar,name]=person(author);
  const meta=el('div','comment-meta');const time=el('button','ts',n.endMs!==null?`${short(n.startMs)} – ${short(n.endMs)}`:short(n.startMs));time.title=`${timecode(n.startMs)}${n.endMs!==null?' → '+timecode(n.endMs):''} · frame ${frameOf(n.startMs)}`;time.onclick=()=>focusNote(n);meta.append(el('b',null,name),time);if(n.editRequest?.type==='change')meta.append(el('span','ask-badge','For agent'));meta.append(el('span','ago',ago(n.createdAt)));
  const resolve=el('button','resolve');resolve.title=n.status==='done'?'Reopen':'Resolve';resolve.setAttribute('aria-label',resolve.title);resolve.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.5 2.5L16 9.5"/></svg>';resolve.onclick=()=>update(n,{status:n.status==='done'?'open':'done'});meta.append(resolve);parts.push(meta);
  if(editor?.mode==='edit')parts.push(...editor.nodes);else parts.push(el('p','text',n.text));
  if(n.editRequest?.type==='change'){const r=n.editRequest,frames=r.endFrame!=null?`frames ${r.startFrame}–${r.endFrame}`:`frame ${r.startFrame}`;parts.push(el('p','ask-where',r.quote?`On “${r.quote}” · ${frames}`:`On ${frames}`));}
  if(editor?.mode==='labels')parts.push(...editor.nodes);
  else if(n.labels?.length)parts.push(el('div','comment-labels',n.labels.join(' · ')));
  for(const r of thread(n)){const reply=el('div','reply'),body=el('div'),[ra,rname]=person(r.author),head=el('div','reply-meta');head.append(el('b',null,rname),el('span','ago',ago(r.createdAt)));body.append(head,el('p',null,r.text));reply.append(ra,body);parts.push(reply);}
  if(editor?.mode==='reply'){arrange(wrap,editor.nodes);parts.push(wrap);}
  else if(!editor){const actions=el('div','comment-actions');const answer=el('button','link','Reply'),del=el('button','link','Delete');answer.onclick=()=>openEditor(n,'reply');del.onclick=()=>remove(n);const labels=el('button','link edit-labels','Labels');
    labels.onclick=()=>openEditor(n,'labels');
    actions.append(answer,labels);if(author==='you'){const edit=el('button','link','Edit');edit.onclick=()=>openEditor(n,'edit');actions.append(edit);}actions.append(del);parts.push(actions);}
  arrange(main,parts);arrange(c,[avatar,main]);c.onclick=e=>{if(e.target===c||e.target===main||e.target.classList.contains('text'))focusNote(n);};return c;}
function highlightActive(ms){for(const c of document.querySelectorAll('.comment')){const start=Number(c.dataset.start),end=Math.max(Number(c.dataset.end),start+1500);c.classList.toggle('active',ms>=start-100&&ms<=end);}}
function flashCard(n){revealComment(n.status,n.labels);const c=document.querySelector(`.comment[data-id="${n.id}"]`);if(c){c.scrollIntoView({block:'nearest',behavior:'smooth'});c.classList.add('flash');setTimeout(()=>c.classList.remove('flash'),900);}}
async function focusNote(n){panels.show('comments');if(n.videoId!==active?.id)await selectVideo(n.videoId);if(active?.id!==n.videoId)return;seekWhenReady(n.startMs);transcriptPanel.focusAt(n.startMs,n.editRequest,n);flashCard(n);}
// A marker or an agent may point to a comment outside the current filters.
function revealComment(status,labels){
  if(labelFilter.value&&!labels?.includes(labelFilter.value))labelFilter.value='';
  else if(filter===status)return;
  setFilter(status);
}
function setFilter(value){filter=value;document.querySelectorAll('[data-filter]').forEach(x=>x.classList.toggle('active',x.dataset.filter===value));closeIdle();showList();}
async function update(n,changes){try{setNotes(await backend.apply({action:'update',id:n.id,...changes}));setSaveState(savedLabel());if(changes.status)toast(changes.status==='done'?'Comment resolved':'Comment reopened');}catch(e){showToastError(e.message);}}
async function remove(n){try{setNotes(await backend.apply({action:'delete',id:n.id}));toast('Deleted a comment.',async()=>setNotes(await backend.apply({action:'restore',id:n.id})));}catch(e){showToastError(e.message);}}
// Announces what the AI changed: new replies, resolved comments and its own comments.
function aiActivity(before,after){const old=new Map(before.map(n=>[n.id,n]));let replies=0,resolved=0,added=0,first=null;for(const n of after){const prev=old.get(n.id);if(!prev){if(n.author==='ai'){added++;first??=n;}continue;}const fresh=thread(n).filter(r=>r.author==='ai').length-thread(prev).filter(r=>r.author==='ai').length;if(fresh>0){replies++;first??=n;}if(prev.status==='open'&&n.status==='done')resolved++;}
  if(!first)return;const count=n=>n+(n===1?' comment':' comments'),parts=[];if(resolved)parts.push('resolved '+count(resolved));if(replies>resolved)parts.push('replied on '+count(replies-resolved));if(added)parts.push('added '+count(added));toast(`AI editor ${parts.join(' and ')}.`,()=>focusNote(first),'Show');}
// Picks up changes made elsewhere (the agent, another tab) without disturbing an edit or reply in progress.
let notesRefresh=null,agentRefresh=null,requestPoll=null,reviewStale=false,requestStale=false,viewStale=false;
function renderSyncState(){for(const [id,text] of [['#reviewSyncState',reviewStale||requestStale?'Review updates stale':''],['#viewSyncState',viewStale?'Agent view not synced':'']]){const node=$(id);if(node.textContent!==text)node.textContent=text;}}
function loadNotes(){
  if(!notesRefresh)return startNotesRefresh();
  const current=notesRefresh;
  if(!current.next)current.next=current.promise.catch(()=>{}).then(startNotesRefresh);
  return current.next;
}
function showChanges(list){if(JSON.stringify(list)===lastSnapshot)return false;const before=notes,first=!before.length&&!lastSnapshot;setNotes(list);if(!first)aiActivity(before,list);return true;}
// Leaves an edit, a reply or the labels without saving, and shows what changed elsewhere in the meantime.
function closeEditor(d){editors.delete(d.id);showList();}
function showList(){if(!showChanges(backend.comments()))drawNotes();}
// The list was drawn again, so a key press on Save or Cancel lost its place: back to this comment's Labels button, or to
// the filter that now hides the comment. A keyboard click has no detail; after a pointer the focus is left alone.
function focusLabels(id){if(document.activeElement===document.body)(document.querySelector(`.comment[data-id="${id}"] .edit-labels`)??labelFilter).focus();}
function startNotesRefresh(){
  const run={next:null};notesRefresh=run;
  run.promise=refreshNotes().finally(()=>{if(!run.next&&notesRefresh===run)notesRefresh=null;});
  return run.promise;
}
async function refreshNotes(){
  if(viewStale)reportView();
  try{
    await backend.refresh();showLibrary();await reloadIfChanged();
    showChanges(backend.comments());
    reviewStale=false;
  }catch{reviewStale=true;}
  renderSyncState();
  // The open-video poll is optional and runs by itself: a failed or stalled one never holds back comments or their status.
  if(!requestPoll)requestPoll=localViewRequest().then(()=>{requestStale=false;},()=>{requestStale=true;}).finally(()=>{requestPoll=null;renderSyncState();});
  if(!agentRefresh)agentRefresh=transcriptPanel.refreshAgentStatus().catch(()=>{}).finally(()=>{agentRefresh=null;});
}

// Offline app: the local MCP server leaves open-video requests for the page to pick up.
async function localViewRequest(){if(!backend.viewRequest)return;const r=await backend.viewRequest();if(!r?.id||r.id===settingsStore?.getItem('techies-review-view-request'))return;settingsStore?.setItem('techies-review-view-request',r.id);if(Date.now()-Date.parse(r.createdAt)<120000)await openFromAgent(r);}
function toast(text,undo,label='Undo'){clearTimeout(toastTimer);$('#toastText').textContent=text;const action=$('#toastAction');action.hidden=!undo;action.textContent=label;action.onclick=async()=>{$('#toast').classList.remove('show');try{await undo();}catch(e){showToastError(e.message);}};$('#toast').classList.remove('error');$('#toast').classList.add('show');toastTimer=setTimeout(()=>$('#toast').classList.remove('show'),undo?6000:2600);}
function showToastError(text){toast(text);$('#toast').classList.add('error');}

/** Shows the library after a read of it that worked. The first one also shows that it is empty. */
function showLibrary(){const first=startWithWords();syncVideos();if(first&&!videos.length)showEmpty();}
// Video versions. In the browser the file comes from the reviewer's disk; the gate asks for it when needed.
function syncVideos(){const list=[...backend.videos()];if(list.map(v=>v.id).join()===videos.map(v=>v.id).join()){videos=list;rebindActive();return;}const fresh=newestVideos(list).find(v=>!videos.some(x=>x.id===v.id));videos=list;const select=$('#videoSelect');if(videos.length)startWithWords();select.replaceChildren(...newestVideos(videos).map(v=>Object.assign(el('option',null,v.label),{value:v.id})));if(fresh&&videos.length>1&&fresh.addedBy==='ai')toast(`The AI added a new cut: ${fresh.label}`,()=>selectVideo(fresh.id),'Open');if(!videos.some(v=>v.id===active?.id))videos.length?selectVideo((!active&&videos.find(v=>v.id===openBefore)||newestVideos(videos)[0]).id):showEmpty();else{select.value=active.versionOf??active.id;rebindActive();}}
// Keeps the open version current when its details change elsewhere, e.g. the agent's new duration or words.
function rebindActive(){const v=active&&videos.find(x=>x.id===active.id),resized=v&&Number($('#seek').max)!==v.durationMs/1000,replaced=v&&mediaStamp(v)!==mediaShown;if(v)active=v;renderVersions();if(resized){renderDuration();drawNotes();}if(replaced){const dropSelection=!!reviewShown&&JSON.stringify([reviewShown.fps,reviewShown.keepRanges])!==JSON.stringify([v.fps,v.keepRanges??null]);pinnedStart=pinnedEnd=null;$('#rangeEditor').hidden=true;renderStamp();reviewShown=structuredClone(reviewStamp(v));mediaShown=mediaStamp(v);forceWords(v,{dropSelection});}else if(v&&backend.wordsVersion(v)!==wordsShown)refreshWords();}
const mediaStamp=v=>JSON.stringify([v.id,v.durationMs,v.fileVersion,v.mediaRevision,v.fps,v.keepRanges]);
const reviewStamp=v=>({durationMs:v.durationMs,fps:v.fps,keepRanges:v.keepRanges??null,fileVersion:v.fileVersion??null});
const reviewContext=()=>backend.mode==='local'?{reviewContext:reviewShown}:{};
let mediaShown=null,reviewShown=null,wordsShown=null,refreshingWords=false,wordsTimer;
function showWords(){reviewShown=structuredClone(reviewStamp(active));mediaShown=mediaStamp(active);wordsShown=backend.wordsVersion(active);return transcriptPanel.load(active,backend);}
// A new render reloads immediately. New words keep an exact matching selection; a note on changed words waits
// for the next selection, so it cannot be submitted against words the reviewer did not choose.
async function forceWords(v,{dropSelection=false}={}){const words=backend.wordsVersion(v);if(await transcriptPanel.reload(v,backend,{dropSelection})!==false&&active?.id===v.id)wordsShown=words;}
// Words that changed elsewhere come in quietly. A drag or a pending edit finishes first; then this tries again.
async function refreshWords(){if(refreshingWords||!active)return;clearTimeout(wordsTimer);refreshingWords=true;const words=backend.wordsVersion(active);try{if(await transcriptPanel.refresh(active))wordsShown=words;}catch{}finally{refreshingWords=false;} // The old words stay visible; the retry below keeps trying while a newer transcript is pending.
  if(active&&backend.wordsVersion(active)!==wordsShown)wordsTimer=setTimeout(()=>{if(active&&backend.wordsVersion(active)!==wordsShown)refreshWords();},1000);}
// The open video's versions, newest first. A video with one version has no list.
let versionsShown='';
function renderVersions(){const list=active?versionsOf(videos,active.id):[],rows=list.map(v=>({id:v.id,name:`Version ${versionNumber(videos,v)}`,length:short(v.durationMs)})),shown=JSON.stringify([active?.id,rows]);if(shown===versionsShown)return;versionsShown=shown;
  const picker=$('#versionPicker'),select=$('#versionSelect');if(list.length<2)picker.close?.();picker.hidden=list.length<2;if(list.length<2)return;
  select.replaceChildren(...rows.map(r=>{const option=new Option(r.name,r.id);option.dataset.detail=r.length;return option;}));select.value=active.id;
  picker.style.setProperty('--short-name',`"v${versionNumber(videos,active)}"`);picker.toggleAttribute('data-older',!!active.versionOf);}
function gate(title,text,button,action,{demo=false}={}){$('#gate').hidden=false;$('#gateTitle').textContent=title;$('#gateText').textContent=text;$('#gateBtn').textContent=button;$('#gateBtn').onclick=action;$('#gateDemo').hidden=!demo;$('#loading').style.display='none';$('#bigPlay').hidden=true;panels.need('video',{choices:demo?2:1});}
function showEmpty(){keepComposer();closeIdle();active=openBefore=null;libraryPanel.setActive(null);renderVersions();transcriptPanel.load(null,backend);video.removeAttribute('src');video.load();$('#videoTitle').textContent='Video Review';$('#videoSelect').hidden=true;resetComposer();drawNotes();
  gate('Review a video from your computer','Pick a video file, or drop it here. It plays straight from your disk and is never uploaded.','Choose a video…',chooseVideoForBackend,{demo:true});}
async function selectVideo(id){turn++;keepComposer();closeIdle();video.pause();announceReload=false;active=videos.find(v=>v.id===id);showWanted(wanted?.videoId===id?null:wanted);presented=0;explicitTime=0;$('#videoTitle').textContent=active.title;$('#videoSelect').hidden=false;$('#videoSelect').value=active.versionOf??active.id;renderVersions();renderDuration();$('#gate').hidden=true;panels.need(null);showComposer();try{settingsStore?.setItem('techies-review-video',id);}catch{}drawNotes();renderTime(); // Blocked storage leaves the selected version usable without remembering it.
  libraryPanel.setActive(active);
  showWords();
  video.removeAttribute('src');$('#loading').textContent='Loading your video…';$('#loading').style.display='grid';pendingSeek=null;reportView();
  const media=await backend.media(active);if(active?.id!==id)return;
  if(media.url)return play(media.url,{replacement:false});
  offerMedia(active,media);}
// The person may go on to another video while the browser asks about a file or reads it: the answer is then kept for its own
// video, and changes nothing on screen.
function offerMedia(v,media){const name=v.fileName||'the video file';
  if(v.versionOf&&!media.needsPermission)return gate(`Open version ${v.version}`,'Choose the file of this version. It may have a new name since the next version came in.','Choose video…',()=>attachFile(v));
  if(media.needsPermission)gate('Open the video again',`Allow this page to read ${name} from your computer again.`,'Open video',async()=>{try{const {url}=await media.grant();if(active?.id===v.id)play(url);}catch(e){if(active?.id===v.id)gate('Choose the updated video',`This review uses ${name}. ${e.message}`,'Choose updated video…',()=>attachFile(v));}});
  else gate(media.newRender||v.addedBy==='ai'?'Updated cut ready':'Open the video',`Choose ${name} once. This browser will remember the review copy for next time.`,'Choose video…',()=>attachFile(v));}
// Tells the agent which version is open and where the playhead is.
function reportView(){backend?.setView?.({videoId:active?.id??null,playheadMs:active?currentMs():null});}
// The agent asked to show a version, optionally at a time or on a comment. What is typed or chosen and not saved keeps the screen: then
// the request waits above the panels, and the answer 'waiting' tells the agent so.
let wanted=null,asked=0,turn=0;
const editorHolds=mode=>[...editors.values()].some(d=>d.mode===mode&&d.note.videoId===active.id&&hasWords(d));
// What each box (BOXES in drafts.js) holds of the open video that is not saved yet.
const holding={
  comment:composerHolds,edit:()=>editorHolds('edit')||strayNotes.some(s=>s.note.videoId===active.id),reply:()=>editorHolds('reply'),labels:()=>editorHolds('labels'),
  note:()=>transcriptPanel.holds('note'),request:()=>transcriptPanel.holds('request')};
const unsaved=()=>!!active&&BOXES.some(box=>holding[box]());
// asked counts the agent's requests. turn counts what was put on screen, by the person or an agent: after a wait, only
// the newest one goes on.
function showWanted(request){
  const v=request&&videos.find(x=>x.id===request.videoId);
  wanted=v?request:null;$('#agentWants').hidden=!v;if(!v)return;
  const name=versionsOf(videos,v.id).length>1?`${v.title}, version ${versionNumber(videos,v)}`:v.title;
  $('#agentWantsText').textContent=`The AI wants to ${v.id===active.id?'show':'open'} ${name}${request.atMs!=null?` at ${short(request.atMs)}`:''}.`;
}
$('#agentWantsNo').onclick=()=>showWanted(null);
$('#agentWantsOpen').onclick=()=>{const request=wanted;showWanted(null);if(!videos.some(v=>v.id===request.videoId))return showToastError('That video is no longer in the library.');
  // A comment being typed is about the moment it was typed at.
  if(active?.id===request.videoId&&pinnedStart===null&&$('#noteText').value.trim()){pin(currentMs(),pinnedEnd);renderStamp();}
  showForAgent(request).catch(error=>showToastError(error.message));};
async function openFromAgent(request){
  syncVideos();const v=videos.find(x=>x.id===request.videoId);if(!v)return;
  const here=active?.id===v.id,mine=++asked;showWanted(null); // The newest request takes the place of one that waits.
  if(unsaved()&&(!here||request.atMs!=null||request.commentId)){if(here)await showRender();if(mine!==asked)return 'moved';showWanted(request);return 'waiting';}
  return showForAgent(request);
}
async function showRender(){renderDuration();drawNotes();await reloadIfChanged();}
async function showForAgent({videoId,atMs=null,commentId=null}){
  const v=videos.find(x=>x.id===videoId);
  turn++;const going=active?.id!==videoId?selectVideo(videoId):showRender(),mine=turn;
  await going;if(mine!==turn||active?.id!==videoId)return 'moved'; // The person, or a newer request, opened something else.
  if(atMs!==null)seekWhenReady(atMs);
  const n=commentId&&notes.find(x=>x.id===commentId);
  if(n){panels.show('comments');flashCard(n);}
  toast(`The AI opened ${v.title}${atMs!==null?' at '+short(atMs):''}.`);
}
// The agent replaced the open video's file under the same name: play the new render from the same moment.
async function reloadIfChanged(){if(!active||wrongLength===mediaStamp(active))return;const id=active.id,media=await backend.media(active);if(active?.id!==id)return;
  if(!media.url){if(media.newRender&&video.getAttribute('src')){video.pause();video.removeAttribute('src');video.load();offerMedia(active,media);}return;}if(media.url===video.getAttribute('src'))return;
  pendingSeek=currentMs();$('#loading').textContent='Loading the new render…';$('#loading').style.display='grid';announceReload=true;forceWords(active);play(media.url);}
function play(url,{replacement=true}={}){wrongLength=null;if(active&&replacement)transcriptPanel.mediaReplaced(active);$('#gate').hidden=true;panels.need(null);setVideoSource(video,url);video.load();$('#bigPlay').hidden=false;}
async function attachFile(v,pick=pickVideoFile){try{const {file,handle}=await pick();if(v.fileName&&!v.versionOf&&file.name!==v.fileName&&!confirm(`You picked ${file.name}, but this version is ${v.fileName}. Use it anyway?`))return;const media=await backend.attach(v,file,handle);if(active?.id!==v.id)return;play(media.url);if(media.remembered)toast('Video remembered. It will reopen after refresh.');}catch(e){if(e.name!=='AbortError'&&active?.id===v.id)showToastError(e.message);}}

// Adding a video: read its duration and estimate its frame rate from the frames the browser presents.
function probe(file){return new Promise((resolve,reject)=>{const v=Object.assign(document.createElement('video'),{muted:true,playsInline:true,preload:'auto'}),stream=typeof file==='string',url=stream?file:URL.createObjectURL(file);setVideoSource(v,url);
  const cleanup=()=>{v.pause();if(!stream)URL.revokeObjectURL(url);};
  const finish=fps=>{cleanup();resolve({durationMs:Math.round(v.duration*1000),fps});};
  v.onerror=()=>{cleanup();reject(Error('This browser cannot play that file. Try an MP4 (H.264) export, or Chrome or Edge.'));};
  v.onloadedmetadata=async()=>{if(!v.requestVideoFrameCallback||!isFinite(v.duration))return finish(null);const times=[];let done=false;const stop=setTimeout(()=>{done=true;finish(estimate(times));},1500);
    const tick=(now,meta)=>{if(done)return;times.push(meta.mediaTime);if(times.length>=24){done=true;clearTimeout(stop);finish(estimate(times));}else v.requestVideoFrameCallback(tick);};v.requestVideoFrameCallback(tick);try{await v.play();}catch{clearTimeout(stop);finish(null);}};});}
function estimate(times){const gaps=times.slice(1).map((t,i)=>t-times[i]).filter(g=>g>0.004);if(gaps.length<4)return null;const frame=Math.min(...gaps),fps=1/frame;return FPS.reduce((best,x)=>Math.abs(x-fps)<Math.abs(best-fps)?x:best,FPS[0]);}
async function chooseNewVideo(){try{await addFile(await pickVideoFile());}catch(e){if(e.name!=='AbortError')showToastError(e.message);}}
function chooseVideoForBackend(){if(backend?.mode==='local'){$('#localVideoError').textContent='';$('#localVideoDialog').showModal();}else chooseNewVideo();}
async function addFile({file,handle}){
  if(!file.type.startsWith('video/')&&!/\.(mp4|mov|m4v|webm|mkv)$/i.test(file.name))return showToastError('That is not a video file.');
  const dialog=$('#addDialog');$('#addFile').textContent=file.name;$('#addTitle').value=file.name.replace(/\.[^.]+$/,'').replace(/_+/g,' ').replace(/\s+/g,' ').trim();$('#addFpsNote').textContent='Detecting…';$('#addConfirm').disabled=true;dialog.returnValue='';dialog.showModal();
  pendingAdd={file,handle,durationMs:null};
  try{const info=await probe(file);if(pendingAdd?.file!==file)return;pendingAdd.durationMs=info.durationMs;if(info.fps)$('#addFps').value=String(info.fps);$('#addFpsNote').textContent=info.fps?'Detected from the video. Change it if it looks wrong.':'Could not detect it; pick the frame rate the video was exported at.';$('#addConfirm').disabled=false;}
  catch(e){dialog.close();pendingAdd=null;showToastError(e.message);}
}
$('#addDialog').addEventListener('close',async()=>{const item=pendingAdd;pendingAdd=null;if($('#addDialog').returnValue!=='add'||!item?.durationMs)return;try{const v=await backend.addVideo({file:item.file,handle:item.handle,title:$('#addTitle').value.trim()||item.file.name,fps:Number($('#addFps').value),durationMs:item.durationMs});syncVideos();selectVideo(v.id);toast(v.mediaRemembered?'Added. The video will reopen after refresh.':'Added. Browser storage could not remember the video; it will need reopening after refresh.');}catch(e){showToastError(e.message);}});

// Agent connection (hosted app): the same flow as the Native Site Editor's Connect with MCP.
let agentStatus={connected:false,agents:[],waiting:false};
function connectionPrompt(token){
  const url=location.origin+'/mcp',target=$('.preview-version')?'preview':'web';
  return `Connect to my Video Review so you can read and answer my timestamped video comments.

Claude Code:
claude mcp add --transport http video-review-${target} ${url} --header "Authorization: Bearer ${token}"

Codex (~/.codex/config.toml):
[mcp_servers.video_review_${target}]
url = "${url}"
http_headers = { Authorization = "Bearer ${token}" }

Then call list_comments and work through my open comments: make each change in your local copy of the edit, resolve_comment with a short summary, and ask with reply_to_comment when something is unclear. When you render the fixed edit, save it under the same file name as the video I am reviewing: it becomes the next version of that video, and my open comments move to it. Rename the old file first (for example add "-v1" to its name) so I can still open the older version, and do not register the render as a new video. Render to a temporary name and rename it into place once it is finished. Then call open_video on it with the new durationMs and keepRanges, so my tab loads the new render, and send the words of the new cut with set_transcript. Call wait_for_comments to pick up new comments while I keep reviewing. My Video Review tab stays open; the video files are on this computer.`;}
async function copy(text){try{await navigator.clipboard.writeText(text);}catch{const t=el('textarea');t.value=text;document.body.append(t);t.select();document.execCommand('copy');t.remove();}}
const CLIENTS={'claude-code':'Claude Code','claude-ai':'Claude','codex-mcp-client':'Codex',codex:'Codex',cursor:'Cursor'};
function renderAgent(status){agentStatus=status;const btn=$('#agentBtn'),names=[...new Set(status.agents.map(a=>CLIENTS[a.client]||a.client))];btn.classList.toggle('live',names.length>0);btn.classList.toggle('waiting',!names.length&&status.waiting);btn.classList.toggle('primary',!status.connected);btn.classList.toggle('ghost',status.connected);
  btn.disabled=!!status.reconnecting;if(status.reconnecting){$('#agentLabel').textContent='Reconnecting…';$('#agentInfo').textContent='Your saved agent connection will reconnect automatically. No new connection prompt is needed.';return;}
  $('#agentLabel').textContent=names.length?(names.length===1?names[0]:`${names.length} agents`)+' connected':status.waiting?'Waiting for agent…':'Connect agent';
  $('#agentInfo').textContent=names.length?`${names.join(', ')} can read your comments in this browser and reply. Keep this tab open while it works.`:'Paste the copied prompt into Claude Code or Codex. This button changes once the agent connects.';}
let copyingAgent=false;
async function connectAgent(){if(copyingAgent)return;copyingAgent=true;try{const token=await backend.agent.connect();await copy(connectionPrompt(token));toast('Copied a prompt to connect your agent. Paste it into Claude Code or Codex.');}catch(e){showToastError(e.message);}finally{copyingAgent=false;}}
function toggleMenu(menu,show){for(const m of document.querySelectorAll('.menu'))if(m!==menu)m.hidden=true;if(menu)menu.hidden=show===undefined?!menu.hidden:!show;$('#libraryBtn').setAttribute('aria-expanded',String(!$('#libraryMenu').hidden));
  for(const m of document.querySelectorAll('.player-menu'))$(`[aria-controls="${m.id}"]`)?.setAttribute('aria-expanded',String(!m.hidden));}
$('#agentBtn').onclick=e=>{e.stopPropagation();agentStatus.connected?toggleMenu($('#agentMenu')):connectAgent();};
$('#agentCopy').onclick=()=>{toggleMenu($('#agentMenu'),false);connectAgent();};
$('#agentDisconnect').onclick=async()=>{toggleMenu($('#agentMenu'),false);try{await backend.agent.disconnect();toast('Disconnected. Agents can no longer read your comments.');}catch(error){showToastError(error.message);}};
// The tab's storage also holds what is typed in the real app before the demo opened here: that stays.
$('#restartDemo').onclick=()=>{draftsBack=false;try{for(const key of Object.keys(settingsStore))if(key!=='techies-review-drafts')settingsStore.removeItem(key);}catch{}location.reload();}; // A demo without writable storage is already temporary; reloading starts it fresh.
// The file that is open can be the wrong one when the reviewer chose it and nothing could check it, and when a new render
// was announced that this browser cannot tell from it.
$('#moreBtn').onclick=e=>{e.stopPropagation();$('#otherFile').hidden=!active||backend.mode!=='browser';toggleMenu($('#moreMenu'));};
$('#otherFile').onclick=()=>{toggleMenu(null,false);attachFile(active);};
// The Panels menu stays open while panels are ticked on and off; opened from the keyboard, it takes the focus.
$('#panelsBtn').onclick=e=>{const menu=$('#panelsMenu');openPlayerMenu(e,menu);if(!menu.hidden&&e.detail===0)menu.querySelector('button').focus();};
document.addEventListener('click',e=>{if(!e.target.closest('.menu'))toggleMenu(null,false);});

// Wiring
$('#composer').onsubmit=submit;
$('#noteText').addEventListener('focus',()=>{video.pause();$('#composer').classList.add('open');});
$('#noteText').addEventListener('input',()=>{typed(composer.sent,$('#noteText').value);autosize();updateSend();});
$('#noteText').addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();submit();}if(e.key==='Escape'){if(!$('#noteText').value.trim()&&!composer.sent)resetComposer();$('#noteText').blur();}});
$('#stamp').onclick=()=>{
  video.pause();
  const editor=$('#rangeEditor');
  editor.hidden=!editor.hidden;renderStamp();
  if(!editor.hidden)$('#noteStart').focus();
};
for(const id of ['#noteStart','#noteEnd']){$(id).addEventListener('change',()=>{try{readRangeEditor();showError('');seek(pinnedStart);}catch(e){showError(e.message);}});$(id).addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();$(id).dispatchEvent(new Event('change'));$('#noteText').focus();}});}
$('#clearRange').onclick=()=>{pin(null,null);$('#rangeEditor').hidden=true;renderStamp();};
$('#importTranscript').onclick=()=>{if(!active)return showToastError('Open a video first.');const selected=active,input=Object.assign(el('input'),{type:'file',accept:'application/json,.json'});input.onchange=async()=>{if(!input.files[0])return;try{await transcriptPanel.import(selected,backend,input.files[0]);await loadNotes();toast('Transcript attached. No transcription credits used.');}catch(error){showToastError(error.message);}};input.click();};
$('#playCut').onclick=playWholeCut;$('#cutsSwitch').onclick=()=>setCuts(!cutsOn);$('#askAgentNote').onclick=()=>submit(null,true);setCuts(cutsOn);
$('#play').onclick=togglePlay;$('#bigPlay').onclick=togglePlay;video.onclick=togglePlay;
$('#prevFrame').onclick=()=>active&&step(-1);$('#nextFrame').onclick=()=>active&&step(1);$('#seek').oninput=e=>{const ms=Number(e.target.value)*1000;seek(ms);};
$('#mute').onclick=()=>{video.muted=!video.muted;$('#mute').textContent=video.muted?'Muted':'Sound';};
function toggleFullscreen(){document.fullscreenElement?document.exitFullscreen():$('#dock').requestFullscreen();}
$('#fullscreen').onclick=toggleFullscreen;

// Player menus: speed, settings and Panels. Fixed to the screen above or below their button, so no panel, full screen
// or screen edge clips them; each shows its state on its own buttons.
function placeMenu(menu){const floor=menu===markerMenu?Math.max(8,$('#dock').getBoundingClientRect().top+8):8;const r=$(`[aria-controls="${menu.id}"]`).getBoundingClientRect(),h=menu.offsetHeight,w=menu.offsetWidth,above=r.top-h-8,edge=document.documentElement.clientWidth;menu.style.right=`${Math.max(8,Math.min(edge-r.right,edge-w-8))}px`;menu.style.top=`${above>=floor?above:Math.max(floor,Math.min(r.bottom+8,innerHeight-h-8))}px`;}
const placeOpenMenus=()=>{for(const menu of document.querySelectorAll('.player-menu:not([hidden])'))placeMenu(menu);};
function openPlayerMenu(e,menu){e.stopPropagation();toggleMenu(menu);if(!menu.hidden)placeMenu(menu);}
$('#speed').onclick=e=>openPlayerMenu(e,$('#speedMenu'));
$('#versionSelect').onchange=e=>selectVideo(e.target.value);
$('#settingsBtn').onclick=e=>openPlayerMenu(e,$('#settingsMenu'));
// Escape closes an open player menu from anywhere (Safari does not focus a clicked button). It is caught first and
// goes no further, so that one Escape never also leaves the transcript's edit bar or reaches the player shortcuts.
document.addEventListener('keydown',e=>{const menu=e.key==='Escape'&&document.querySelector('.player-menu:not([hidden])');if(!menu)return;
  e.preventDefault();e.stopPropagation();const inside=menu.parentElement.contains(document.activeElement);toggleMenu(null,false);if(inside)$(`[aria-controls="${menu.id}"]`).focus();},true);
document.addEventListener('scroll',placeOpenMenus,{capture:true,passive:true});
addEventListener('resize',placeOpenMenus);document.addEventListener('fullscreenchange',()=>toggleMenu(null,false));

function renderSpeed(){const rate=video.playbackRate;$('#speed').textContent=speedLabel(rate);$('#speed').setAttribute('aria-label',`Playback speed, ${speedLabel(rate)}`);for(const b of document.querySelectorAll('[data-speed]'))b.setAttribute('aria-pressed',String(Number(b.dataset.speed)===rate));}
// A new video resets the browser's speed to 1× without a ratechange event in Chromium, so the button also re-reads
// the speed when a video loads; it always shows what the video really plays at.
video.addEventListener('ratechange',renderSpeed);video.addEventListener('loadedmetadata',renderSpeed);
// A speed chosen from the keyboard hands focus back to the speed button, so it is not lost when the menu hides.
for(const b of document.querySelectorAll('[data-speed]'))b.onclick=()=>{const focused=document.activeElement===b;toggleMenu(null,false);video.playbackRate=Number(b.dataset.speed);renderSpeed();if(focused)$('#speed').focus();};

function applySettings(){saveSettings(settingsStore,settings);
  for(const b of document.querySelectorAll('[data-setting]'))b.setAttribute('aria-pressed',String(settings[b.dataset.setting]===b.dataset.value));
  document.body.classList.toggle('theater',settings.theater);$('#theaterItem').setAttribute('aria-pressed',String(settings.theater));panels.setTheater(settings.theater);
  const keys=settings.arrows==='frame'?['←','→']:[',','.'];$('#prevFrame').title=`Previous frame (${keys[0]})`;$('#nextFrame').title=`Next frame (${keys[1]})`;
  if(active){renderDuration();renderTime();}
  // Theater moves the gear a long way; the open menu follows it once the new layout is drawn.
  requestAnimationFrame(placeOpenMenus);}
for(const b of document.querySelectorAll('[data-setting]'))b.onclick=()=>{settings[b.dataset.setting]=b.dataset.value;applySettings();};
$('#theaterItem').onclick=()=>{settings.theater=!settings.theater;applySettings();};
$('#fullscreenItem').onclick=()=>{toggleMenu(null,false);toggleFullscreen();};
applySettings();panels.start();
$('#videoSelect').onchange=e=>selectVideo(e.target.value);
document.querySelectorAll('[data-filter]').forEach(b=>b.onclick=()=>setFilter(b.dataset.filter));
$('#exportBtn').onclick=()=>{toggleMenu(null,false);if(!active)return;const items=mine().map(n=>({...n,timecode:timecode(n.startMs),startFrame:frameOf(n.startMs),endFrame:n.endMs===null?null:frameOf(n.endMs),sourceSpans:sourceSpans(active,n.startMs,n.endMs)}));download(active.id+'-review-comments.json',{schemaVersion:1,exportedAt:new Date().toISOString(),video:{id:active.id,title:active.title,label:active.label,fps:active.fps,fingerprint:active.fingerprint,durationMs:active.durationMs},comments:items});};
$('#backupBtn').onclick=()=>{toggleMenu(null,false);download(`video-review-backup-${new Date().toISOString().slice(0,10)}.json`,backend.backup());};
$('#importBtn').onclick=()=>{toggleMenu(null,false);const input=Object.assign(el('input'),{type:'file',accept:'application/json,.json'});input.onchange=async()=>{try{await backend.importState(JSON.parse(await input.files[0].text()));syncVideos();await loadNotes();toast('Backup imported.');if(!active&&videos.length)selectVideo(newestVideos(videos)[0].id);}catch(e){showToastError(e.message);}};input.click();};
$('#removeVideo').onclick=async()=>{toggleMenu(null,false);if(!active||!confirm(`Remove "${active.label}"${versionsOf(videos,active.id).length>1?', all its versions':''} and its comments from this browser? The video file itself is not touched.`))return;await backend.removeVideo(active.id);syncVideos();await loadNotes();};
$('#addVideo').onclick=chooseNewVideo;
$('#localVideoForm').onsubmit=async event=>{if(event.submitter?.value!=='add')return;event.preventDefault();$('#localVideoConfirm').disabled=true;try{const added=await backend.addPath($('#localVideoPath').value,$('#localVideoTitle').value);syncVideos();await selectVideo(added.id);$('#localVideoDialog').close();toast('Added a reference to the recording.');}catch(error){$('#localVideoError').textContent=error.message;}finally{$('#localVideoConfirm').disabled=false;}};
document.addEventListener('keydown',e=>{const onWords=e.key===' '&&!e.shiftKey&&(e.target.id==='transcriptText'||e.target.classList.contains('transcript-word'));if(e.defaultPrevented||['INPUT','TEXTAREA','SELECT','TECHIES-SELECT'].includes(e.target.tagName)||(e.key===' '&&e.target.closest('#cutsSwitch,[aria-controls],[aria-haspopup],.panel-bar,#resetLayout,.label-options,.comment-actions,.edit-row,#composer'))||(e.target.closest('dialog,#transcriptText,.menu')&&!onWords)||e.ctrlKey||e.metaKey||e.altKey||!active||!video.getAttribute('src'))return;const actions={' ':togglePlay,k:togglePlay,ArrowLeft:()=>arrow(-1),',':()=>step(-1),ArrowRight:()=>arrow(1),'.':()=>step(1),j:()=>jumpBy(-5000),l:()=>jumpBy(5000),c:openComposer,n:openComposer,i:markStart,o:markEnd,Escape:()=>{pin(null,null);renderStamp();}};const action=actions[e.key.length===1?e.key.toLowerCase():e.key];if(action){e.preventDefault();action();}});
// Drop a video anywhere to add it (hosted app).
let dragDepth=0;
document.addEventListener('dragenter',e=>{if(backend?.mode!=='browser'||!e.dataTransfer.types.includes('Files'))return;dragDepth++;$('#dropHint').hidden=false;});
document.addEventListener('dragleave',()=>{if(--dragDepth<=0){dragDepth=0;$('#dropHint').hidden=true;}});
document.addEventListener('dragover',e=>{if(backend?.mode==='browser')e.preventDefault();});
document.addEventListener('drop',async e=>{if(backend?.mode!=='browser')return;e.preventDefault();dragDepth=0;$('#dropHint').hidden=true;const item=[...e.dataTransfer.items].find(i=>i.kind==='file');if(!item)return;const asks=active&&!video.getAttribute('src')&&!$('#gate').hidden?active:null,handle=item.getAsFileSystemHandle?await item.getAsFileSystemHandle():null;const file=handle?await handle.getFile():item.getAsFile();
  if(asks?.fileName===file.name)attachFile(asks,async()=>({file,handle}));else addFile({file,handle});});
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&backend)loadNotes().catch(()=>{});});
setInterval(()=>{if(!document.hidden&&backend?.mode==='local')loadNotes().catch(()=>{});},4000);
setInterval(()=>document.querySelectorAll('.comment').forEach(c=>{const n=notes.find(x=>x.id===c.dataset.id);const a=c.querySelector('.ago');if(n&&a)a.textContent=ago(n.createdAt);}),60000);

function startSuite(){
  const suite=$('techies-suite');
  // Register listeners before the custom element upgrades and probes the helper.
  if(!backend?.discover)suite.removeAttribute('enable-helper');
  else{
    let selected;
    async function refresh(id){
      selected=id;
      await backend.discover(id);
      if(!$('#libraryMenu').hidden)libraryPanel.refresh();
      if(active&&!video.getAttribute('src'))await reloadIfChanged();
    }
    suite.addEventListener('techies:helperready',e=>refresh(e.detail.activeId));
    suite.addEventListener('techies:videoselect',e=>refresh(e.detail.id));
    suite.addEventListener('techies:helperevent',({detail})=>{
      if(detail.type==='active-changed'||!selected||detail.videoId===selected)refresh(detail.videoId||selected);
    });
  }
  import('./suite/suite-nav.js');
}

async function init(){
  try{
    document.querySelectorAll('[data-demo]').forEach(el=>el.hidden=!inDemo);$('#openDemo').hidden=inDemo;
    keptWords=Object(await draftStore.claim(performance.getEntriesByType('navigation')[0]?.type==='reload')); // First, so nothing shows or saves while it waits. An object, as null means that nothing is left to bring back.
    backend=inDemo?demoBackend(settingsStore,{onOpenVideo:openFromAgent}):await openBackend({onExternalChange:()=>{loadNotes().catch(()=>{});},onViewStatus:ok=>{viewStale=!ok;renderSyncState();},onAgentStatus:renderAgent,onOpenVideo:openFromAgent,onMediaNotice:message=>toast(message)}); // Refresh handles known read failures and displays stale state; this event callback has no awaiting caller.
    document.body.dataset.mode=backend.mode;
    if(backend.mode==='browser'){$('#addVideo').hidden=false;$('#agentBtn').hidden=false;}else document.querySelectorAll('[data-browser]').forEach(b=>b.hidden=true);
    // Read before the first video shows, which saves itself as the open one.
    try{openBefore=settingsStore?.getItem('techies-review-video');}catch{} // Blocked storage starts with the first available version.
    await backend.load().catch(error=>{if(!draftsBack)throw error;}); // A refresh that was faster has shown the library already.
    showLibrary(); // A video that a refresh or an agent opened meanwhile stays open.
  }catch(e){
    if(e.code==='LOCAL_UNAVAILABLE'){
      $('#libraryBtn').disabled=true;
      document.querySelectorAll('[data-browser]').forEach(b=>b.hidden=true);
      gate('Review library unavailable',e.message,'Retry',()=>location.reload());
    }else{showError(e.message);$('#loading').textContent='Could not open the review library.';}
  }
}
init().finally(startSuite);
