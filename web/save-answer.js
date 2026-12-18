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
  const {action,id,videoId,createdAt,text}=command;
  if(action==='add')return createdAt?comments.some(c=>c.videoId===videoId&&c.createdAt===createdAt&&c.text===String(text).trim()):null;
  const comment=comments.find(c=>c.id===id);
  if(action==='update'&&comment){
    if('text' in command&&comment.text!==String(text).trim()||'status' in command&&comment.status!==command.status)return false;
    // Labels are merged with changes made elsewhere, so others than asked for say nothing.
    return !('labels' in command)||String(comment.labels||[])===String(command.labels)||null;
  }
  if(action==='reply'&&command.status==='done')return comment?.status==='done';
  return null;
}
