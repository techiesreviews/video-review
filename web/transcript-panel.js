import {normalizeTranscript,activeWordIndex,originalOmissions} from './transcript-core.js';
import {skipRemoved,previewDuration,exportCut,removedRanges,playbackRemovals} from './cut-core.js';
import {createWaveform} from './waveform-panel.js';
import {barKey,suggestion,recentNotes,afterDelete,broughtBackLine,sentLine,barSpotOffWords,deletedIds,pauseOfCut} from './edit-bar-core.js';
import {createTranscriptEditing,LOADING_TEXT,CUTS_REFUSED_TEXT,REFUSED_TEXT,REMOVED_TEXT} from './transcript-editing.js';
import {RULES} from './review-core.js';
import {clock} from './time-format.js';
import {pageStorage} from './demo.js';
import {waitingNotes} from './save-answer.js';
import {sending,typed,newer,giveBack} from './drafts.js';
/** Stored words as the panel shows them. onVersion goes along, so a cut says which version it was made on. */
const shownWords=(data,v)=>data?{...normalizeTranscript(data,v.durationMs),onVersion:data.onVersion}:null;

const $=s=>document.querySelector(s);
const stamp=ms=>clock(ms,{places:3,hours:false});
function element(tag,cls,text){const node=document.createElement(tag);if(cls)node.className=cls;if(text!=null)node.textContent=text;return node;}

export function createTranscriptPanel({media,seek,playContext,request,updateRequest,cancelRequest=async()=>{},keepNote=()=>{},landed=async()=>false,showError,pause=()=>{},cutsOn=()=>true,notify=()=>{},togglePlay=()=>{},agentConnected=async()=>false}){
  // drawnJoins: the joins the marks on screen were drawn from (drawJoins); drawnCutPauses likewise (drawCutPauses).
  let drawnJoins=null,drawnCutPauses=null,wordNodes=[],spaceNodes=[],highlighted=-1,videoId=null,loadToken=0,dragAnchor=null,dragEnd=null,dragMoved=false,dragShift=false,suppressClick=false,pendingFocus=null;
  const body=$('#transcriptText');
  let backendRef=null,videoRef=null,barTarget=null,dragPoint=null,scrollFrame=null;
  let pauseNodes=[],currentNode=null,auditionRange=null,pauseThreshold=450;
  // A note typed on a selection a reload could not bring back: the next selection on the same video gets it. A later
  // refusal with no note typed keeps it.
  let carriedNote='';
  // comingBack: what was selected with the words that a reload of the page brought back.
  let comingBack=null;
  const leftNotes=new Map(),joined=(...texts)=>texts.filter(text=>text?.trim()).join(' ').replaceAll('\n',' '),unsentNote=()=>joined(carriedNote,editing.noteId?'':noteBox.value);
  // The words Enter sent, until their save is over. left: what the box held when another video opened meanwhile. moved: the
  // box is about something else by now.
  let onWay=null;
  /** Words that lost their box wait on their own video for the next selection. */
  function putBack(id,text){if(!text.trim())return;if(id===videoId)carriedNote=joined(carriedNote,text);else leftNotes.set(id,joined(leftNotes.get(id),text));}
  /** Before something else is chosen: a half-typed request goes along to it (showBar), without what Enter is saving. */
  function takeAlong(){
    const going=onWay&&onWay.videoId===videoId&&onWay.left===null&&!onWay.moved?onWay:null;
    let text=editing.noteId?'':noteBox.value;
    if(going){typed(going.sent,noteBox.value);text=newer(going.sent,noteBox.value);going.moved=true;}
    noteBox.value='';carriedNote=joined(carriedNote,text);
  }
  function sendOver(own,saved){
    if(onWay===own)onWay=null;
    // An opened note that is not saved is kept by the comment it belongs to (keepNote).
    if(own.left!==null)putBack(own.videoId,saved||own.opened?newer(own.sent,own.left):giveBack(own.sent,own.left));
    else if(!saved&&!own.opened&&(own.moved||!noteBox.value.includes(own.sent.value)))putBack(own.videoId,own.sent.value);
  }
  // Newer words of the open video on their way (null when none are), the note being sent, and the length the words were
  // shown for.
  let reloading=null,noteSaving=null,shownMs=null,dropPending=false;
  function renewing(run){const mine=reloading=run().finally(()=>{if(reloading===mine)reloading=null;});return mine;}
  // The loudness under chosen words or a chosen join came in or went (a build's next stretch, a build that stopped, the
  // server's measurement): the cut shown on the waveform is worked out again, so Delete saves the cut that is shown and
  // Hear cut plays it. Times set with the handles stay as they are (bounds keeps them). This runs after every stretch of
  // a build, so a cut that has not moved is left alone, and one that has keeps a zoomed view and a time being typed
  // (moveRange). A selection too short to cut has no cut (bounds gives none): one appears, or goes, with the loudness.
  const showCutAgain=()=>{const chosen=editing.selection;if(chosen&&chosen.kind!=='source')waveform.moveRange(editing.bounds());};
  let store=null;try{store=pageStorage();}catch{} // Blocked storage: notes still to close are known until the page closes.
  // What is selected and what an edit does live in transcript-editing.js; this file draws it and passes clicks in.
  const editing=createTranscriptEditing({saveTranscript:(v,data,options)=>backendRef.saveTranscript(v,data,options),request,updateRequest,cancelRequest,keepNote,landed,onError:error=>showError(error.message),onLoudnessChange:showCutAgain,waiting:waitingNotes(store)});
  // The local app measures each video's loudness on the server (backend.loudness); online, or when the server has no
  // ffmpeg, the waveform's own decode gives it as the browser reads the audio. A decode that is in while the
  // server still measures stands in until the server's result arrives (setLoudness). Without either, cuts fall back to
  // the transcript's word times. A decode's loudness goes when a new render replaces the file (the next decode measures it).
  // A decode that is not needed for the loudness only draws the bars, at a lower rate (decodeRate in cut-boundary.js).
  // The decode's loudness is measured in slices; until it is in, a Delete waits for it as it waits for the server's.
  media.addEventListener('loadstart',()=>{if(videoRef)editing.mediaChanged(videoRef.id,media.currentSrc);});
  const needsLoudness=()=>!!videoRef&&(!editing.hasLoudness(videoRef.id)||editing.decodedLoudness(videoRef.id));
  const waveform=createWaveform({media,seek,pause,onRange:adjustSelection,needsLoudness,onLoudness:value=>{if(needsLoudness())editing.setLoudness(videoRef.id,value,{from:media.currentSrc});},onLoudnessLost:src=>editing.decodeStopped(src),onAudition:range=>{playContext(Math.max(0,range.startMs-750),Math.min(videoRef.durationMs,range.endMs+750));auditionRange=range;}});
  try{pauseThreshold=Number(pageStorage().getItem('techies-review-pause-threshold'))||450;}catch{} // Blocked storage uses the default pause threshold.
  if(![250,450,650,1000].includes(pauseThreshold))pauseThreshold=450;
  $('#pauseThreshold').value=String(pauseThreshold);
  function centre(node){if(!node||node.hidden||dragAnchor!=null)return;const rect=node.getBoundingClientRect(),area=body.getBoundingClientRect();body.scrollTop+=rect.top+rect.height/2-area.top-body.clientHeight/2;}
  function reflow(){const follow=$('#followTranscript').checked;body.classList.toggle('follow-centred',follow);const line=parseFloat(getComputedStyle(body).lineHeight)||32;const panel=$('#transcriptPanel'),siblings=[...panel.children].filter(n=>n!==body&&!n.hidden&&!['absolute','fixed'].includes(getComputedStyle(n).position));const available=Math.max(parseFloat(getComputedStyle(body).minHeight)||0,panel.clientHeight-siblings.reduce((sum,n)=>sum+n.getBoundingClientRect().height,0)-2);const pad=Math.max(0,(available-line)/2);body.style.setProperty('--reading-pad',pad+'px');if(follow)centre(currentNode);waveform.reflow();placeBar();}
  new ResizeObserver(reflow).observe(body);
  const readingLayout=new ResizeObserver(reflow);for(const node of [$('#transcriptPanel'),$('#waveformPanel'),$('.transcript-tools'),$('#cutPreviewBar')])readingLayout.observe(node);
  $('#followTranscript').onchange=reflow;
  // The bar floats next to the selected words (TOOLS-129), placed as the script editor places its bar, never above the Text panel.
  const bar=$('#transcriptSelection');let placeFrame=null;
  function placeBar(){
    if(bar.hidden)return;
    const nodes=[...body.querySelectorAll('.selected')].filter(n=>n.getClientRects().length),anchors=nodes.length?nodes:barTarget?.isConnected?[barTarget]:[];
    const area=body.getBoundingClientRect(),v=window.visualViewport,seenTop=v?.offsetTop||0,seenEnd=v?v.offsetTop+v.height:innerHeight,top=Math.max(area.top,seenTop),end=Math.min(area.bottom,$('#transcriptPanel').getBoundingClientRect().bottom,seenEnd);
    const rects=anchors.map(n=>n.getBoundingClientRect()),first=rects[0]||{top:end,bottom:end,left:area.left,right:area.left},last=rects.at(-1)||first,w=bar.offsetWidth;
    // Lined up within the transcript; on a phone the bar is as wide as the screen, so the screen is its room.
    const inArea=w<=area.width-16,left=inArea?area.left:0,shift=r=>({top:r.top,bottom:r.bottom,left:r.left-left,right:r.right-left});
    const {x,y}=barSpotOffWords({first:shift(first),last:shift(last),w,h:bar.offsetHeight,top,panelTop:Math.max(bar.closest('.panel').getBoundingClientRect().top,seenTop),vw:inArea?area.width:document.documentElement.clientWidth,end,seenTop,seenEnd,line:parseFloat(getComputedStyle(body).lineHeight)||first.bottom-first.top});
    bar.style.setProperty('--bar-x',left+x+'px');bar.style.setProperty('--bar-y',y+'px');
  }
  function placeSoon(){if(placeFrame==null)placeFrame=requestAnimationFrame(()=>{placeFrame=null;placeBar();});}
  for(const node of [body,$('#transcriptPanel')])node.addEventListener('scroll',placeSoon,{passive:true});addEventListener('resize',placeSoon);window.visualViewport?.addEventListener('resize',placeSoon);window.visualViewport?.addEventListener('scroll',placeSoon);
  new ResizeObserver(placeSoon).observe(bar);
  // A word under "Removed in Resolve" has no note box, so a waiting note stays for the next selection that has one.
  function showBar(target=null){barTarget=target;bar.hidden=false;notice();if(carriedNote&&editing.selection?.kind!=='source'){noteBox.value=carriedNote;carriedNote='';ghostState();}primaryState();placeBar();}
  // A short line on the panel for a refused edit with no selection to show it on; empty, it takes no room but stays in
  // the page, so screen readers announce it.
  function notice(text=''){$('#transcriptNotice').textContent=text;}
  // The first button deletes; on words that are all deleted already it brings them back instead.
  const DELETE_TITLE='Remove the selected words from the cut. Backspace or Delete does the same when the box is empty. Ctrl+Z undoes.';
  function primaryState(){const button=$('.bar-delete'),back=editing.toRestore().length>0;button.textContent=back?'Restore':'Delete';button.title=back?'Bring these deleted words back into the cut.':DELETE_TITLE;}
  $('#pauseThreshold').onchange=()=>{pauseThreshold=Number($('#pauseThreshold').value);try{pageStorage().setItem('techies-review-pause-threshold',String(pauseThreshold));}catch{}takeAlong();render();tick(media.currentTime*1000,!media.paused);}; // Blocked storage keeps this tab’s chosen pause threshold in memory.
  function selectionState(){const selected=editing.selection;if(!selected)return;$('#selectionTime').textContent=`${stamp(selected.startMs)} – ${stamp(selected.endMs)}`;$('#selectionQuote').textContent=selected.quote;waveform.setRange(editing.bounds());}
  function adjustSelection(range){if(!range){clear();return;}if(editing.adjust(range))selectionState();}
  const noteBox=$('#transcriptNote');
  function ghostState(){
    const ghost=$('#transcriptGhost'),value=noteBox.value,atEnd=noteBox.selectionStart===value.length&&noteBox.selectionEnd===value.length;
    let full=document.activeElement===noteBox&&atEnd?suggestion(value,recentNotes(backendRef?.comments?.()||[])):'';
    ghost.replaceChildren();if(full){const typed=element('b','',value);ghost.append(typed,document.createTextNode(full.slice(value.length)));}
    // A suggestion that runs past the edge of the box could be accepted unseen, so it is not offered.
    // Once the typed text itself is wider than the box this is always true, so long notes get no suggestion, on purpose.
    if(full&&ghost.scrollWidth>ghost.clientWidth+1){ghost.replaceChildren();full='';}
    noteBox.dataset.suggestion=full;$('#barTab').hidden=!full;return full;
  }
  function barStatus(text=''){$('#barStatus').textContent=text;}
  /** True while newer words load. An edit or a note waits for them, so it never lands on words nobody has seen. */
  function loadingWords(){if(reloading)barStatus(LOADING_TEXT);return !!reloading;}
  function keepDraft(draft){if(draft&&!$('#transcriptSelection').hidden){noteBox.value=draft;ghostState();}}
  function showNote(text=''){noteBox.value=text;barStatus();ghostState();}
  // A note opened from a comment saves its typing after a short pause; leaving it saves it at once (transcript-editing.js).
  function noteState(id=null,text='',base='',was=undefined){editing.editNote(id,base,was);showNote(text);}
  // With the bar closed (the box that had the focus is hidden), the focus goes to the words, as Escape does, not to the page.
  function focusWords(index,isWord=true){
    const active=document.activeElement;if(active&&active!==document.body&&!bar.contains(active))return;
    const target=isWord?wordNodes[index]:null;if(target&&!target.hidden)target.focus({preventScroll:true});else body.focus({preventScroll:true});
  }
  function focusBar(){if(!$('#transcriptSelection').hidden)noteBox.focus({preventScroll:true});}
  // clearView empties what shows the selection; clear also drops the selection itself.
  function clearView(){auditionRange=null;showNote();for(const n of body.querySelectorAll('.selected'))n.classList.remove('selected');$('#transcriptPanel').classList.remove('source-selection');$('#restoreOriginalSelection').hidden=true;$('#restoreOriginalSelection').disabled=false;bar.hidden=true;barTarget=null;waveform.setRange(null);}
  function clear(){editing.clear();clearView();}
  function choose(a,b=a,{focus=true}={}){
    if(!editing.transcript?.words.length)return;
    takeAlong();$('#transcriptPanel').classList.remove('source-selection');$('#restoreOriginalSelection').hidden=true;for(const n of body.querySelectorAll('.source-word.selected'))n.classList.remove('selected');
    const selected=editing.selectWords(a,b);showNote();
    for(let i=0;i<wordNodes.length;i++)wordNodes[i].classList.toggle('selected',i>=selected.a&&i<=selected.b);
    markSpaces();
    $('#selectionTime').textContent=`${stamp(selected.startMs)} – ${stamp(selected.endMs)}`;
    $('#selectionQuote').textContent=selected.quote;showBar();selectionState();if(focus)focusBar();
  }
  // play: false when a selection comes back after a reload, so the playhead stays where it is.
  function chooseCut(cut,node=null,{play=true,focus=true}={}){
    takeAlong();clear();editing.selectCut(cut);
    $('#selectionTime').textContent=stamp(cut.atMs);$('#selectionQuote').textContent='Join '+cut.id+' — listen before and after the cut';showBar(node);
    if(play)seek(cut.atMs);
    selectionState();if(focus)focusBar();
  }
  function choosePause(previous,next,node,{play=true,focus=true}={}){
    takeAlong();clearView();const selected=editing.selectPause(previous,next);$('#selectionTime').textContent=`${stamp(selected.startMs)} – ${stamp(selected.endMs)}`;$('#selectionQuote').textContent=selected.quote;showBar(node);selectionState();
    if(play)seek(selected.startMs);if(focus)focusBar();
  }
  function render(){
    clear();body.replaceChildren();wordNodes=[];spaceNodes=[];pauseNodes=[];currentNode=null;highlighted=-1;
    const transcript=editing.transcript;
    if(!transcript){body.append(element('p','transcript-empty','No transcript attached to this version yet. Import its word-timed JSON, or ask your connected agent to attach the HappyScribe words.'));return;}
    let count=0,paragraph=null;drawnJoins=null;drawnCutPauses=null;
    for(let i=0;i<transcript.words.length;i++){
      const word=transcript.words[i],previous=transcript.words[i-1];
      if(!paragraph||count>=38||(previous&&word.startMs-previous.endMs>650)){
        paragraph=element('p','transcript-paragraph');const time=element('button','paragraph-time',stamp(word.startMs));time.type='button';time.setAttribute('aria-label','Play at '+stamp(word.startMs));time.onclick=()=>seek(word.startMs);paragraph.append(time);body.append(paragraph);count=0;
      }
      if(previous&&word.startMs-previous.endMs>pauseThreshold){
        const pause=element('button','transcript-join transcript-pause',((word.startMs-previous.endMs)/1000).toFixed(1)+' s pause');
        pause.type='button';pause.title='Review this gap; keep natural breaths and deliberate emphasis';
        pause.dataset.startMs=previous.endMs;pause.dataset.endMs=word.startMs;
        pause.onclick=()=>choosePause(previous,word,pause);
        pauseNodes.push(pause);
        paragraph.append(pause,document.createTextNode(' '));
      }
      const node=element('span','transcript-word',word.text);node.dataset.index=i;node.tabIndex=i===0?0:-1;node.setAttribute('role','button');node.setAttribute('aria-label',`${word.text}, ${stamp(word.startMs)}`);node.title=stamp(word.startMs);
      node.onclick=e=>{if(suppressClick)return;if(e.shiftKey&&editing.anchor!=null){choose(editing.anchor,i);return;}if(node.classList.contains('removed-word')){restoreWord(i);return;}editing.anchor=i;choose(i);seek(word.startMs);};
      node.onkeydown=e=>{if(e.key==='Enter'||(e.key===' '&&e.shiftKey)){e.preventDefault();if(e.shiftKey&&editing.anchor!=null)choose(editing.anchor,i);else if(e.key==='Enter'&&node.classList.contains('removed-word'))restoreWord(i);else{editing.anchor=i;choose(i);seek(word.startMs);}}else if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();const next=Math.max(0,Math.min(wordNodes.length-1,i+(e.key==='ArrowLeft'?-1:1)));node.tabIndex=-1;wordNodes[next].tabIndex=0;wordNodes[next].focus();if(e.shiftKey){editing.anchor??=i;choose(editing.anchor,next,{focus:false});}}};
      // The space after a word is its own element, so a selection or a cut reads as one band, not separate boxes.
      const space=element('span','transcript-space',' ');space.dataset.after=i;
      paragraph.append(node,space);wordNodes.push(node);spaceNodes.push(space);count++;
    }
    refreshCuts();search();reflow();
  }
  function dragTo(x,y){
    const direct=document.elementFromPoint(x,y)?.closest('.transcript-word,.transcript-space');let index=direct&&!direct.hidden?Number(direct.dataset.index??direct.dataset.after):null;
    if(index==null){let best=Infinity;for(let i=0;i<wordNodes.length;i++){const node=wordNodes[i];if(node.hidden)continue;for(const r of node.getClientRects()){const dy=Math.max(r.top-y,0,y-r.bottom),dx=Math.max(r.left-x,0,x-r.right),distance=dy*dy*9+dx*dx;if(distance<best){best=distance;index=i;}}}}
    if(index==null)return;dragEnd=index;dragMoved||=dragEnd!==dragAnchor;
    if(dragMoved){for(let i=0;i<wordNodes.length;i++)wordNodes[i].classList.toggle('selected',!wordNodes[i].hidden&&i>=Math.min(dragAnchor,dragEnd)&&i<=Math.max(dragAnchor,dragEnd));markSpaces();}
  }
  function autoScroll(){if(dragAnchor==null)return;const r=body.getBoundingClientRect(),y=dragPoint.y;const delta=y<r.top+30?-Math.min(16,(r.top+30-y)/2):y>r.bottom-30?Math.min(16,(y-r.bottom+30)/2):0;if(delta){body.scrollTop+=delta;dragTo(dragPoint.x,Math.max(r.top+2,Math.min(r.bottom-2,y)));}scrollFrame=requestAnimationFrame(autoScroll);}
  body.addEventListener('pointerdown',event=>{const word=event.target.closest('.transcript-word');if(!word||event.button!==0||event.pointerType==='touch')return;
    pause();event.preventDefault();dragShift=event.shiftKey&&editing.anchor!=null;dragAnchor=dragShift?editing.anchor:Number(word.dataset.index);dragEnd=Number(word.dataset.index);dragMoved=dragShift&&dragEnd!==dragAnchor;dragPoint={x:event.clientX,y:event.clientY};body.setPointerCapture(event.pointerId);scrollFrame=requestAnimationFrame(autoScroll);});
  body.addEventListener('pointermove',event=>{if(dragAnchor==null)return;dragPoint={x:event.clientX,y:event.clientY};dragTo(event.clientX,event.clientY);});
  // A quick drag can skip the last move, so the word under the pointer on release ends the selection. A plain click on a
  // crossed-out word (no drag, no Shift) brings back just that word.
  body.addEventListener('pointerup',event=>{if(dragAnchor==null)return;cancelAnimationFrame(scrollFrame);dragTo(event.clientX,event.clientY);const first=dragAnchor,last=dragEnd,moved=dragMoved,shift=dragShift;dragAnchor=dragEnd=null;dragShift=false;if(body.hasPointerCapture(event.pointerId))body.releasePointerCapture(event.pointerId);suppressClick=true;setTimeout(()=>{suppressClick=false;},0);
    if(!moved&&!shift&&wordNodes[first]?.classList.contains('removed-word')){restoreWord(first);return;}
    editing.anchor=first;choose(first,last);if(!moved)seek(editing.transcript.words[last].startMs);});
  body.addEventListener('pointercancel',()=>{dragAnchor=dragEnd=null;dragShift=false;cancelAnimationFrame(scrollFrame);});
  function search(){
    const nodes=[...body.querySelectorAll('.transcript-word,.source-word')],query=$('#transcriptSearch').value.trim().toLowerCase(),text=nodes.map(n=>n.textContent.toLowerCase()).join(' '),matches=[];
    if(query){let at=text.indexOf(query);while(at>=0){matches.push([at,at+query.length]);at=text.indexOf(query,at+Math.max(1,query.length));}}
    let cursor=0;for(const node of nodes){const end=cursor+node.textContent.length;node.classList.toggle('found',matches.some(([a,b])=>cursor<b&&end>a));cursor=end+1;}
  }
  $('#transcriptSearch').addEventListener('input',search);
  $('#transcriptSearch').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();const match=body.querySelector('.found');if(match){if(match.classList.contains('source-word')){match.click();centre(match);}else{centre(match);const index=Number(match.dataset.index);editing.anchor=index;choose(index,index,{focus:false});seek(editing.transcript.words[index].startMs);}}}});
  $('#clearTranscriptSelection').onclick=()=>{window.getSelection()?.removeAllRanges();clear();};
  // The transcript always shows every original word (Lex, 2026-11-08). Deleted words stay where they were, struck through
  // and dimmed; clicking one brings back just that word (TOOLS-463). Playback and the exported cut list skip them.
  // The join marks, each before the first word at or after it. A save can bring back joins another editor changed on
  // the same words, so they are drawn again whenever the transcript's joins differ from the ones on screen.
  function drawJoins(){
    const cuts=editing.transcript?.cuts||[],key=JSON.stringify(cuts);if(key===drawnJoins)return;drawnJoins=key;
    for(const join of body.querySelectorAll('.transcript-join[data-cut-id]')){if(join.nextSibling?.nodeType===Node.TEXT_NODE)join.nextSibling.remove();join.remove();}
    let i=0;
    for(const cut of [...cuts].sort((a,b)=>a.atMs-b.atMs)){
      while(i<wordNodes.length&&editing.transcript.words[i].startMs<cut.atMs)i++;
      if(i===wordNodes.length)break;
      const join=element('button','transcript-join'+(cut.risk?' risky':''),'↔ '+cut.id);
      join.type='button';join.dataset.cutId=cut.id;join.title='Listen around the join at '+stamp(cut.atMs);join.setAttribute('aria-label',join.title);join.onclick=()=>chooseCut(cut,join);wordNodes[i].before(join,document.createTextNode(' '));
    }
    // A join kept selected through a save (Undo or Restore with a note typed): the bar follows its new mark, or closes
    // when another editor removed or moved that join, as reselect treats a missing join. Its typed note waits for the
    // next selection. A moved join closes too, so a note is never sent with the old time.
    const kept=editing.selection?.cutId;
    if(kept){
      const cut=cuts.find(c=>c.id===kept),node=[...body.querySelectorAll('.transcript-join[data-cut-id]')].find(n=>n.dataset.cutId===kept);
      if(node&&cut.atMs===editing.selection.atMs)barTarget=node;
      else{const draft=editing.noteId?'':noteBox.value;clear();carriedNote=draft||carriedNote;notice('That join changed elsewhere, so it is no longer selected.');}
    }
  }
  /** A gap shorter than the pause setting still gets its pause mark while a cut with no words belongs to it (see
   *  pauseOfCut), so that cut can be selected and brought back like any pause. */
  function drawCutPauses(){
    const wordless=editing.edits().filter(e=>!e.wordIds?.length),key=JSON.stringify(wordless.map(e=>[e.startMs,e.endMs]));
    if(key===drawnCutPauses)return;drawnCutPauses=key;
    for(const node of body.querySelectorAll('.transcript-pause.cut-only')){node.nextSibling?.remove();node.remove();}
    pauseNodes=pauseNodes.filter(n=>!n.classList.contains('cut-only'));
    const words=editing.transcript?.words||[];
    for(const cut of wordless){
      // Also before the first word or after the last one.
      const i=pauseOfCut(words,cut),previous=words[i-1]||null,word=words[i]||null,startMs=previous?previous.endMs:0;
      if(!words.length||pauseNodes.some(n=>Number(n.dataset.startMs)===startMs))continue;
      const pause=element('button','transcript-join transcript-pause cut-only','');
      pause.type='button';pause.title='A cut pause; select it to bring it back';
      pause.dataset.startMs=startMs;pause.dataset.endMs=word?word.startMs:videoRef.durationMs;
      pause.onclick=()=>choosePause(previous,word,pause);
      pauseNodes.push(pause);
      if(word)wordNodes[i].before(pause,document.createTextNode(' '));else spaceNodes.at(-1).after(pause);
    }
  }
  /** A space is selected or cut when the words on both sides of it are, so a run reads as one band. */
  function markSpaces(){
    for(let i=0;i<spaceNodes.length;i++){const a=wordNodes[i],b=wordNodes[i+1],both=name=>!!b&&a.classList.contains(name)&&b.classList.contains(name);spaceNodes[i].classList.toggle('selected',both('selected'));spaceNodes[i].classList.toggle('removed',both('removed-word'));}
  }
  function refreshCuts(){
    const transcript=editing.transcript,edits=editing.edits(),gone=deletedIds(edits),busy=editing.busy;
    for(const block of body.querySelectorAll('.source-removal'))block.remove();
    drawJoins();drawCutPauses();
    for(let i=0;i<wordNodes.length;i++){const word=transcript.words[i],removed=gone.has(word.id);wordNodes[i].classList.toggle('removed-word',removed);wordNodes[i].setAttribute('aria-label',removed?`Deleted: ${word.text}, ${stamp(word.startMs)}, press Enter to bring it back`:`${word.text}, ${stamp(word.startMs)}`);wordNodes[i].title=removed?`${stamp(word.startMs)} · click to bring this word back`:stamp(word.startMs);}
    markSpaces();
    const ranges=removedRanges(edits);
    // A cut with no words inside a word marks the pause it belongs to as cut, though none of that pause's time is.
    const held=new Set(edits.filter(e=>!e.wordIds?.length).map(e=>{const i=pauseOfCut(transcript.words,e);return i?transcript.words[i-1].endMs:0;}));
    for(const gap of pauseNodes){const a=Number(gap.dataset.startMs),b=Number(gap.dataset.endMs),cut=ranges.reduce((n,[x,y])=>n+Math.max(0,Math.min(b,y)-Math.max(a,x)),0),seconds=ms=>(ms/1000).toFixed(1);gap.classList.toggle('removed-pause',cut>0||held.has(a));gap.textContent=cut>0?`${seconds(b-a)} → ${seconds(b-a-cut)} s pause`:`${seconds(b-a)} s pause`;}
    if(transcript)renderOriginalOmissions();
    waveform.setCuts(edits);
    $('#cutPreviewBar').hidden=!edits.length;$('#undoTranscriptCut').disabled=busy;
    $('#cutPreviewStatus').textContent=edits.length?`Preview cut · ${stamp(previewDuration(videoRef.durationMs,edits))} · ${((videoRef.durationMs-previewDuration(videoRef.durationMs,edits))/1000).toFixed(1)} s removed`:'';
    if(!bar.hidden){primaryState();placeBar();}
    search();
  }
  const comments=()=>backendRef?.comments?.()||[];
  async function requestSourceRestore(selection,button){
    if(editing.alreadyAsked(selection,comments())){if(button)button.disabled=true;return;}
    if(editing.busy||loadingWords())return;if(button)button.disabled=true;pause();
    try{await editing.askRestore(selection);}
    catch(error){showError(error.message);}finally{if(button)button.disabled=false;refreshCuts();}
  }
  function chooseSource(group,index,event){
    event?.preventDefault();pause();takeAlong();const {lo,hi}=editing.selectSource(group,index,{extend:!!event?.shiftKey});clearView();currentNode=null;
    const selected=editing.selection;
    const block=[...body.querySelectorAll('.source-removal')].find(n=>n.dataset.sourceGap===group.id);
    block?.querySelectorAll('.source-word').forEach((node,i)=>node.classList.toggle('selected',i>=lo&&i<=hi));
    $('#selectionTime').textContent=`Original ${stamp(selected.sourceStartMs)} – ${stamp(selected.sourceEndMs)}`;$('#selectionQuote').textContent=selected.quote;$('#transcriptPanel').classList.add('source-selection');$('#restoreOriginalSelection').hidden=false;showBar();centre(block?.querySelector('.selected'));placeBar();
  }
  function renderOriginalOmissions(){
    const transcript=editing.transcript,asked=comments();
    for(const group of originalOmissions(transcript,videoRef)){
      const block=element('span','source-removal');block.dataset.sourceGap=group.id;
      const head=element('span','source-removal-head',`Removed in Resolve · original ${stamp(group.sourceStartMs)} – ${stamp(group.sourceEndMs)}`);block.append(head);
      const text=element('span','source-removal-words');
      if(group.words.length)group.words.forEach((word,i)=>{const node=element('span','source-word',word.text);node.dataset.wordId=word.id;node.tabIndex=0;node.setAttribute('role','button');node.title='Select to request this word back from the original';node.onclick=e=>chooseSource(group,i,e);node.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();chooseSource(group,i,e);}};text.append(node,document.createTextNode(' '));});
      else text.textContent=((group.sourceEndMs-group.sourceStartMs)/1000).toFixed(2)+' s of pause';
      const whole=editing.wholeGap(group),requested=editing.alreadyAsked(whole,asked);
      const restore=element('button','restore-cut source-restore',requested?'Restore requested':'Restore in Resolve');restore.type='button';restore.disabled=editing.busy||requested;restore.onclick=()=>requestSourceRestore(whole,restore);
      block.append(text,restore);
      const index=transcript.words.findIndex(w=>w.id===group.beforeWordId),target=index>=0?wordNodes[index]:null;
      if(target)target.before(block);else body.append(block);
    }
  }
  $('#restoreOriginalSelection').onclick=()=>{if(editing.selection?.kind==='source')requestSourceRestore(editing.selection,$('#restoreOriginalSelection'));};
  // An edit saved while a new transcript came in: the panel loads it again, so it shows what was saved. Saved on a
  // video no longer open: that video shows it when opened, and nothing is said over this one.
  function failed(error){
    if(error.refused){if(error.videoId===videoRef?.id)reloadRefused(error.cuts?CUTS_REFUSED_TEXT:REFUSED_TEXT);return;}
    // A save that worked before a later step failed (closing a note) has already dropped the selection; the view follows.
    if(!editing.selection)clearView();
    if(error.saved&&error.videoId!==videoRef?.id)return;
    // Nothing was saved and the selection is still there: the line beside it says to try again.
    if(error.retry&&editing.selection&&!bar.hidden)barStatus(error.message);else showError(error.message);
    if(error.saved)panel.load(videoRef,backendRef);}
  // A save the store refused because the words changed elsewhere (an agent, another tab): this video's newer words are
  // loaded, the selection comes back on them with the typed note, the text keeps its scroll, and a short line says so,
  // so the edit can be made again. Nothing is saved, so the newer words stay as they are.
  function reloadRefused(text){const exact=!!reloading;return renewing(()=>loadRefused(exact,text));}
  async function loadRefused(exact,text){
    const token=++loadToken,v=videoRef,backend=backendRef;
    let transcript;
    try{const data=await backend.transcript(v);if(token!==loadToken)return;transcript=shownWords(data,v);}
    catch(error){if(token===loadToken)showError(error.message);return;}
    showKept(transcript,v,{text:transcript?text:REMOVED_TEXT,exact});
  }
  /** Shows these words with the selection and the typed note kept, and `text` beside them. A note whose words are gone
   *  waits for the next selection; with exact, so does one whose words, pause or join are not the same any more. */
  function showKept(transcript,v,{text='',exact=false,dropSelection=false}={}){
    // Read once the words are in, so a word picked or letters typed while they loaded are kept.
    const selected=editing.selection,opened=editing.noteId&&{note:editing.openNote,text:noteBox.value},draft=opened?'':noteBox.value,scroll=body.scrollTop;
    const active=document.activeElement,focus=!active||active===document.body||bar.contains(active)||body.contains(active);
    // A span set with the handles belongs to the old cut's times, so on a new cut the whole words are selected.
    const times=({words})=>JSON.stringify(words.map(w=>[w.id,w.startMs,w.endMs]));
    const precise=()=>selected.precise&&shownMs===v.durationMs&&times(editing.transcript)===times(transcript);
    const chosen=dropSelection||dropPending?null:!exact?selected:transcript&&selected&&sameIn(selected,editing.transcript,transcript)?{...selected,precise:precise()}:null;
    const waiting=carriedNote;show(transcript,v);if(transcript)dropPending=false;tick(tickedMs,!media.paused,false);body.scrollTop=scroll;
    if(transcript&&chosen&&reselect(chosen,{focus})){
      if(opened){editing.resumeNote(opened.note);showNote(opened.text);carriedNote=waiting;}else keepDraft(draft);
      barStatus(text);
    }else{carriedNote=draft||carriedNote;notice(text);}
  }
  /** True when the next transcript holds the selected words with the same text (ids alone can be handed out again) from
   *  the same take, as far as both know where they were recorded, or the same join at the same time. */
  function sameIn(chosen,before,next){
    if(chosen.cutId)return next.cuts.some(c=>c.id===chosen.cutId&&c.atMs===chosen.atMs);
    const spoken=({words})=>{const [a,b]=[chosen.firstWordId,chosen.lastWordId].map(id=>words.findIndex(w=>w.id===id));return a<0?[]:words.slice(a,b+1);};
    // Where a word was recorded is on the word itself, or else in the original transcript under the same id.
    const originals=[before,next].map(t=>new Map((t.original?.words||[]).map(w=>[w.id,w])));
    const taken=(w,{original},lookup)=>{const raw=lookup.get(w.id);return [w.sourceStartMs??raw?.startMs,w.sourceEndMs??raw?.endMs,w.clipId??raw?.clipId,original?.sourceId||null];};
    const was=spoken(before),now=spoken(next);
    return !!now.length&&now.length===was.length&&now.every((w,i)=>{const old=taken(was[i],before,originals[0]);return w.text===was[i].text&&taken(w,next,originals[1]).every((value,k)=>value==null||old[k]==null||value===old[k]);});
  }
  /** Selects the same thing on the newer words: words by id (else at their time), the same pause, the same join, and a
   *  span set with the waveform handles exactly. False when it is gone, or is not something an edit is made on. */
  function reselect(chosen,{focus}){
    const words=editing.transcript.words,at=id=>words.findIndex(w=>w.id===id);
    if(chosen.cutId){
      const cut=editing.transcript.cuts.find(c=>c.id===chosen.cutId);if(!cut)return false;
      chooseCut(cut,[...body.querySelectorAll('.transcript-join')].find(n=>n.dataset.cutId===cut.id)||null,{play:false,focus});
    }else if(chosen.kind==='pause'){
      const i=at(chosen.firstWordId),node=i>=0&&words[i+1]?.id===chosen.lastWordId?pauseNodes.find(n=>Number(n.dataset.startMs)===words[i].endMs):null;
      if(!node)return false;choosePause(words[i],words[i+1],node,{play:false,focus});
    }else if(chosen.kind==null&&chosen.a!=null){const {first,last}=editing.target(chosen.startMs,chosen);editing.anchor=first;choose(first,last,{focus});}
    else return false;
    if(chosen.precise&&editing.adjust({startMs:chosen.startMs,endMs:chosen.endMs}))selectionState();
    return true;
  }
  const spokenIn=({firstWordId,lastWordId},words)=>{const [a,b]=[firstWordId,lastWordId].map(id=>words.findIndex(w=>w.id===id));return a<0?null:words.slice(a,b+1).map(w=>w.text).join(' ');};
  /** After a reload of the page: the same words, pause or join are selected again, with what was typed for them. When they
   *  are not the same any more, the typed words wait for the next selection. */
  function selectAgain(){
    if(comingBack?.videoId!==videoId||!carriedNote||!editing.transcript)return;
    const {chosen,spoken}=comingBack,{words,cuts}=editing.transcript;comingBack=null;
    if(chosen.cutId?cuts.some(c=>c.id===chosen.cutId&&c.atMs===chosen.atMs):spokenIn(chosen,words)===spoken)reselect(chosen,{focus:false});
  }
  function hasDraft(){const selected=editing.selection;return !editing.noteId&&!!noteBox.value.trim()&&!!selected&&selected.kind!=='source';}
  // An unsent note, including letters typed while an edit was saving, is handed back for the next selection.
  const draftAfter=done=>done.noteOpen?'':noteBox.value;
  async function removeSelection(){
    const selected=editing.selection;if(!selected||editing.busy||selected.kind==='source'||editing.toRestore().length||loadingWords())return;
    // A note typed but not sent belongs to these words, so it is saved with the cut's own note; Ctrl+Z puts it back in the box.
    const typedRaw=editing.noteId?'':noteBox.value;
    try{
      const done=await editing.remove({typed:typedRaw});if(!done)return;
      const boxNow=draftAfter(done),draft=boxNow.startsWith(typedRaw)?boxNow.slice(typedRaw.length).trimStart():boxNow;
      clearView();refreshCuts();seek(Math.max(0,done.edit.startMs-500));
      // Like a video editor: the words after the cut stay selected so the next delete or note is one key away.
      const after=afterDelete({next:done.next,draft,wasWords:done.wasWords});
      if(after.show==='next'){editing.anchor=done.next;choose(done.next);keepDraft(after.draft);barStatus(done.line);centre(wordNodes[done.next]);}
      // The very last words: they stay selected only when letters were typed during the save, so those are not lost.
      else if(after.show==='deleted'){editing.anchor=done.first;choose(done.first,done.last);keepDraft(after.draft);barStatus(done.line);}
      else focusWords(done.first,done.wasWords);
    }
    catch(error){failed(error);}finally{refreshCuts();}
  }
  async function undoCut(){
    if(!editing.edits().length||editing.busy)return;notice();const fromBar=document.activeElement===noteBox;
    // A half-typed note belongs to what it was typed on, so that selection and the note stay untouched.
    const stay=hasDraft();
    try{
      const done=await editing.undo({keep:stay});if(!done)return;
      if(stay){barStatus(broughtBackLine({noteResolved:!!done.note}));return;}
      const draft=draftAfter(done);clearView();refreshCuts();seek(done.edit.startMs);
      // The words that came back are selected again, so a mistaken undo is one Backspace from being redone. A note waiting
      // from a refused edit is in the box once they are selected, and stays next to the cut's own note.
      if(done.first>=0&&done.last>=done.first){editing.anchor=done.first;choose(done.first,done.last,{focus:false});keepDraft([done.note,draft,noteBox.value].filter(Boolean).join(' '));barStatus(broughtBackLine({selectedAgain:!noteBox.value}));if(fromBar)focusBar();}
    }
    catch(error){failed(error);}finally{refreshCuts();}
  }
  async function restoreCut(ids,{fromBar=false}={}){
    if(!editing.edits().some(e=>ids.includes(e.id))||editing.busy)return;notice();pause();
    // With keep, the current selection and its note are left exactly as they are (bringing a cut back must not move a half-typed note).
    const stay=fromBar||hasDraft();
    try{
      const done=await editing.restore(ids,{keep:stay});if(!done)return;
      if(stay)barStatus(broughtBackLine({noteResolved:done.noteResolved,selectedAgain:fromBar&&!noteBox.value}));
      else{clearView();refreshCuts();seek(done.back[0].startMs);}
    }catch(error){failed(error);}finally{refreshCuts();}
  }
  /** Brings back one crossed-out word; the rest of its cut stays cut, as one cut or two around it. */
  async function restoreWord(i){
    const word=editing.transcript?.words[i];if(!word||editing.busy)return;notice();pause();
    const stay=hasDraft();
    try{
      const done=await editing.restoreWords([word.id],{keep:stay});if(!done)return;
      if(stay)barStatus(broughtBackLine({noteResolved:done.noteResolved}));
      // The word that came back is selected, so a mistaken click is one Backspace from being redone.
      else{clearView();refreshCuts();seek(Math.max(0,word.startMs-500));focusWords(i);editing.anchor=i;choose(i,i,{focus:false});barStatus(broughtBackLine({noteResolved:done.noteResolved,selectedAgain:true}));}
    }catch(error){failed(error);}finally{refreshCuts();}
  }
  /** The bar's Restore on a selection that is all cut: those words come back (only those), or the selected pause's cut. */
  async function restoreSelection(){
    const selected=editing.selection;if(!selected||editing.busy||loadingWords())return;
    if(selected.kind==='pause'){await restoreCut(editing.toRestore().map(e=>e.id),{fromBar:true});return;}
    notice();pause();
    try{const done=await editing.restoreWords(editing.selectedIds(),{keep:true});if(done)barStatus(broughtBackLine({noteResolved:done.noteResolved,selectedAgain:!noteBox.value}));}
    catch(error){failed(error);}finally{refreshCuts();}
  }
  $('#undoTranscriptCut').onclick=undoCut;
  $('#exportTranscriptCut').onclick=()=>{const url=URL.createObjectURL(new Blob([JSON.stringify(exportCut(editing.transcript,videoRef),null,2)],{type:'application/json'})),link=document.createElement('a');link.href=url;link.download=videoId+'-cut.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
  document.addEventListener('keydown',event=>{const typing=event.target.closest('input,textarea,[contenteditable="true"]');if(typing||event.altKey)return;
    const onScreen=$('#transcriptPanel').closest('.panel').hasAttribute('data-on');
    if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='z'&&onScreen&&editing.edits().length){event.preventDefault();undoCut();}
    else if(['Delete','Backspace'].includes(event.key)&&onScreen&&editing.selection&&!event.repeat){event.preventDefault();removeSelection();}
    else if(event.key==='Escape'&&onScreen&&editing.selection){event.preventDefault();leaveBar();}});
  $('.bar-delete').onclick=async()=>{
    if(!editing.selection)return;const back=editing.toRestore();
    if(back.length)await restoreSelection();else await removeSelection();
    focusBar();
  };
  // One text box: Enter sends it as a request to the agent (kept as a note in the comment list either way).
  async function sendBar(){
    const value=noteBox.value;if(!value.trim()||!editing.selection||editing.sending||loadingWords())return;
    const own=onWay={videoId,opened:!!editing.noteId,sent:sending(value),left:null,moved:false},note=editing.openNote;
    try{
      // Letters typed after Enter, while the note is still saving, stay in the box.
      const saving=editing.send(value).then(done=>{sendOver(own,!!done);if(done?.current)noteState(null,newer(own.sent,noteBox.value));return done;},error=>{sendOver(own,false);if(own.opened&&editing.openNote===note&&noteBox.value!==value)editing.noteTyped(noteBox.value);throw error;});
      noteSaving=saving.catch(()=>{}); // Reload waits for completion; the awaited saving promise below reports the error in this function’s catch.
      const done=await saving;
      if(done?.current){barStatus(done.kind==='updated'?'Note updated.':sentLine(await agentConnected()));}
    }catch(error){showError(error.message);}finally{focusBar();ghostState();}
  }
  $('#transcriptNoteForm').onsubmit=event=>{event.preventDefault();sendBar();};
  function leaveBar(){const selected=editing.selection,target=selected?.a!=null?wordNodes[selected.a]:null;window.getSelection()?.removeAllRanges();clear();if(target&&!target.hidden)target.focus({preventScroll:true});else body.focus({preventScroll:true});}
  noteBox.addEventListener('keydown',event=>{
    const value=noteBox.value,atEnd=noteBox.selectionStart===value.length&&noteBox.selectionEnd===value.length;
    const action=barKey(event,{value,suggestion:noteBox.dataset.suggestion||'',caretAtEnd:atEnd});
    // Enter never submits the form directly; only the 'send' action sends, so Shift+Enter does nothing.
    if(event.key==='Enter'&&!event.isComposing)event.preventDefault();
    if(!action)return;event.preventDefault();
    if(action==='accept'){noteBox.value=noteBox.dataset.suggestion;noteBox.setSelectionRange(noteBox.value.length,noteBox.value.length);noteBox.dispatchEvent(new Event('input'));}
    else if(action==='send')sendBar();
    else if(action==='delete'){removeSelection().then(focusBar);}
    else if(action==='undo')undoCut();
    else if(action==='play')togglePlay();
    else if(action==='clear-text'){noteBox.value='';noteBox.dispatchEvent(new Event('input'));}
    else if(action==='clear-selection')leaveBar();
  });
  noteBox.addEventListener('input',()=>{typed(onWay?.sent,noteBox.value);barStatus();ghostState();editing.noteTyped(noteBox.value);});
  for(const name of ['keyup','click','focus','blur','select'])noteBox.addEventListener(name,ghostState);
  function focusAt(ms,editRequest=null,comment=null){
    const transcript=editing.transcript;
    if(!transcript){pendingFocus={ms,editRequest,comment};return;}
    if(editRequest?.type==='restore'&&transcript.original){const group=originalOmissions(transcript,videoRef).find(g=>g.sourceStartMs<=editRequest.sourceStartMs&&g.sourceEndMs>=editRequest.sourceEndMs);if(group){currentNode=null;centre([...body.querySelectorAll('.source-removal')].find(n=>n.dataset.sourceGap===group.id));}return;}
    const {first,last,cut,seekMs}=editing.target(ms,editRequest);
    if(seekMs!=null)seek(seekMs);
    // An opened comment fills the box with its own text, so a waiting note keeps waiting.
    takeAlong();const waiting=comment?carriedNote:'';choose(first,last,{focus:false});
    if(cut){editing.selectCut(cut);$('#selectionTime').textContent=stamp(cut.atMs);$('#selectionQuote').textContent='Join '+cut.id;}
    centre(wordNodes[first]);selectionState();
    if(comment){noteState(comment.id,comment.text,'',comment.text);carriedNote=waiting;}
  }
  let tickedMs=0;
  function tick(ms,playing,follow=$('#followTranscript').checked){
    tickedMs=ms;if(!playing)auditionRange=null;waveform.tick(ms);const transcript=editing.transcript;if(!transcript)return;
    const index=activeWordIndex(transcript.words,ms);
    if(index!==highlighted){if(highlighted>=0)wordNodes[highlighted]?.classList.remove('spoken');highlighted=index;if(index>=0)wordNodes[index]?.classList.add('spoken');}
    let gap=null;for(const node of pauseNodes){const active=ms>=Number(node.dataset.startMs)&&ms<Number(node.dataset.endMs)&&!node.hidden;node.classList.toggle('playing',active);if(active)gap=node;}
    const next=index>=0?wordNodes[index]:gap;
    if(next&&next!==currentNode){currentNode=next;if(follow&&dragAnchor==null)centre(currentNode);}
  }
  function removals(){return playbackRemovals(cutsOn(),editing.edits(),auditionRange);}
  // render() leaves the cut controls alone when there is no transcript, so they are hidden first; drawing words shows them again.
  function show(transcript,v){$('#cutPreviewBar').hidden=true;waveform.setCuts([]);editing.load(transcript,v);shownMs=v.durationMs;$('#transcriptSummary').textContent=transcript?`${transcript.words.length} words · ${transcript.label} · timings approximate`:'Use your existing HappyScribe word timings';render();}
  function inUse(){return dragAnchor!=null||editing.busy;}
  function focusPending(){if(!pendingFocus)return;const focus=pendingFocus;pendingFocus=null;focusAt(focus.ms,focus.editRequest,focus.comment);}
  async function reloadWords(v,backend,{dropSelection=false}={}){
    const token=++loadToken;backendRef=backend;videoRef=v;waveform.load(v);
    // A note being sent leaves the box first, so it does not come back as a half-typed one.
    try{const data=await backend.transcript(v);await noteSaving;if(token!==loadToken)return false;showKept(shownWords(data,v),v,{exact:true,dropSelection});focusPending();return true;}
    catch(error){await noteSaving;if(token===loadToken){showKept(null,v);$('#transcriptSummary').textContent='Could not load transcript';showError(error.message);}return false;}
  }
  const panel={
    async refreshAgentStatus(){
      const message=$('#barStatus').textContent;
      if(![sentLine(null),sentLine(false),sentLine(true)].includes(message))return;
      const status=await agentConnected();
      if($('#barStatus').textContent===message&&sentLine(status)!==message)barStatus(sentLine(status));
    },
    mediaReady:waveform.mediaReady,
    async load(v,backend){
      const sameFile=v?.id===videoId&&v?.fileVersion===videoRef?.fileVersion;
      const token=++loadToken;reloading=null;dropPending=false;
      // A half-typed note stays with its video and waits there for the next selection. One on its way waits for its save.
      if(v?.id!==videoId){
        const going=onWay&&onWay.videoId===videoId&&onWay.left===null?onWay:null,note=going&&!going.moved?carriedNote:unsentNote(),from=videoId;
        if(going){going.left=going.moved?'':noteBox.value;typed(going.sent,going.left);}
        videoId=v?.id;carriedNote=leftNotes.get(videoId)??'';leftNotes.delete(videoId);if(from)putBack(from,note);
      }
      backendRef=backend;videoRef=v;notice();editing.load(null,v);pendingFocus=null;waveform.load(v);$('#cutPreviewBar').hidden=true;$('#transcriptSummary').textContent=v?'Loading transcript…':'Open a video to read its transcript.';render();
      if(!v)return;
      if(backend.loudness&&!(sameFile&&editing.decodedLoudness(v.id)))editing.setLoudness(v.id,backend.loudness(v));
      try{const data=await backend.transcript(v);if(token!==loadToken)return;show(shownWords(data,v),v);selectAgain();focusPending();}
      catch(error){if(token===loadToken){$('#transcriptSummary').textContent='Could not load transcript';showError(error.message);}}
    },
    /** The open video changed (an agent's new cut): its words and waveform follow, and a half-typed note stays. */
    async reload(v,backend,{dropSelection=false}={}){
      if(v.id!==videoId)return this.load(v,backend);
      dropPending||=dropSelection;
      return renewing(()=>reloadWords(v,backend,{dropSelection}));
    },
    /** Loads the open video's newer words in place: the text keeps its scroll, and a waiting note or line stays. False when
     *  they are not shown: something is selected or being saved, or another load took over. What this page saved itself is
     *  on screen already, so nothing is drawn again for it. */
    async refresh(v){
      if(v.id!==videoId||inUse()||reloading)return false;
      const token=++loadToken,shown=editing.transcript,data=await backendRef.transcript(v);
      if(token!==loadToken||inUse()||editing.transcript!==shown)return false;
      const transcript=shownWords(data,v);
      if(shown&&transcript&&JSON.stringify(shownWords(shown,v))===JSON.stringify(transcript)){videoRef=v;return true;}
      videoRef=v;showKept(transcript,v,{exact:true});focusPending();return true;
    },
    /** The open video plays another file now (a new render): the waveform and the loudness that cuts snap to follow it. What
     *  is selected, cut or being typed stays. */
    mediaReplaced(v){if(v.id!==videoId)return;videoRef=v;waveform.renew(v);if(backendRef.loudness)editing.setLoudness(v.id,backendRef.loudness(v));},
    async import(v,backend,file){
      if(!v)throw Error('Open a video first.');if(file.size>8*1024*1024)throw Error('Transcript files must be under 8 MB.');
      const json=JSON.parse(await file.text()),parsed=normalizeTranscript(json,v.durationMs,v.fps);
      if(json.draftEdits==null)delete parsed.draftEdits; // A file without cuts leaves the ones made here alone.
      try{await backend.saveTranscript(v,parsed);}
      catch(error){throw error.message===RULES.messages.cutsKept?Error('This file would remove cuts made here. Undo them first, or import a file without cuts.'):error;}
      if(videoId===v.id)await this.load(v,backend);
    },
    tick,
    reflow,placeBar,
    reset:clear,
    focusAt,
    removals,
    skip(ms){return skipRemoved(ms,removals());},
    edits(){return editing.edits();},
    showCut(){auditionRange=null;},
    changeContext(startMs,endMs){return editing.changeContext(startMs,endMs);},
    get selection(){return editing.selection;},
    /** True while the note box holds words that are not saved: those of a comment open there (note), or new ones (request). */
    holds(box){return !!onWay&&onWay.videoId===videoId&&onWay.opened===(box==='note')||(box==='note'?editing.noteUnsaved:!!unsentNote().trim());},
    /** The words for the agent that are not saved, by video, to bring back after a reload of the page: what the box holds,
     *  what waits for a selection and what is on its way. asked finds a try that may have been saved. */
    requests(){
      const texts=new Map(leftNotes),own=onWay;texts.set(videoId,unsentNote());
      if(own){
        const now=own.left??(own.moved?null:noteBox.value),rest=now===null?'':newer(own.sent,now),text=own.opened?rest:now===null?own.sent.value:giveBack(own.sent,now);
        // While the box is still about these words, it is in text already.
        texts.set(own.videoId,now===null||own.left!==null?joined(text,texts.get(own.videoId)):joined(carriedNote,text));
      }
      const {asked,selection}=editing,chosen=selection&&selection.kind!=='source'&&!editing.noteId?selection:null;
      return [...texts].filter(([id,text])=>id&&text.trim()).map(([id,text])=>({videoId:id,text,asked:asked?.videoId===id?asked:null,
        ...(chosen&&id===videoId?{chosen,spoken:spokenIn(chosen,editing.transcript.words)}:{})}));
    },
    /** Brings them back, before a video is shown. landed(asked) says whether that try was saved after all. */
    bringBack(list,landed){
      for(const {videoId:id,text,asked,chosen,spoken} of list){
        const there=!!asked&&text.startsWith(asked.text)&&landed(asked),left=there?text.slice(asked.text.length).trim():text;
        if(asked&&!there)editing.askedBefore(asked);
        putBack(id,left);if(left&&chosen)comingBack={videoId:id,chosen,spoken};
      }
    },
    get unsavedNotes(){return editing.unsavedNotes;},
    get hasNote(){return this.holds('note')||this.holds('request');},
    get selecting(){return dragAnchor!=null;},
  };
  return panel;
}
