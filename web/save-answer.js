// What the page says when a request gets no readable answer: the connection dropped, or something between the page and
// the app (a tunnel, a proxy) answered with an empty or foreign page.

// Looked up afterwards: the change did not land.
export const NOT_SAVED_TEXT='Not saved. Try again.';
// The look-up failed as well, so nobody here knows. Such an error is marked unsure.
export const UNSURE_TEXT='No answer, so this may not be saved. Try again.';
export const NOT_LOADED_TEXT='Could not load. Try again.';

/** An error whose message already says to try again. unsure: the change may have landed. */
export const retryError=(text,marks={})=>Object.assign(Error(text),{retry:true},marks);

/** Whether a comment command is in these comments: true, false, or null when they cannot tell. */
export function commentLanded(command,comments){
  const {action,id,videoId,createdAt,text,replyId}=command;
  if(action==='add')return createdAt?comments.some(c=>c.videoId===videoId&&c.createdAt===createdAt&&c.text===String(text).trim()):null;
  const comment=comments.find(c=>c.id===id);
  if(action==='update'&&comment){
    if('text' in command&&comment.text!==String(text).trim()||'status' in command&&comment.status!==command.status)return false;
    // Labels are merged with changes made elsewhere, so others than asked for say nothing.
    return !('labels' in command)||String(comment.labels||[])===String(command.labels)||null;
  }
  if(action==='reply'&&replyId)return comment?!!comment.replies?.some(r=>r.id===replyId):null;
  if(action==='reply'&&command.status==='done')return comment?.status==='done';
  return null;
}

const WAITING_KEY='video-review-waiting-notes',WAITING_MOST=50;
/** Comments still to be closed ({videoId,which,reason}), kept in the page's storage so a reload does not forget them.
 *  Without storage (blocked or full) they are kept as long as the page is open. */
export function waitingNotes(store){
  let list=[],kept=store;
  const read=()=>{
    try{const saved=JSON.parse(kept.getItem(WAITING_KEY)||'[]');return Array.isArray(saved)?saved.filter(n=>n?.videoId&&n.which):[];}
    catch{return [];} // unreadable: as if nothing waited
  };
  return {
    all:()=>kept?read():list,
    save(notes){
      list=notes.slice(-WAITING_MOST);
      try{kept?.setItem(WAITING_KEY,JSON.stringify(list));}catch{kept=null;}
    },
  };
}
