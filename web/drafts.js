// Words that are typed but not saved yet. While a save runs, a person can go on typing in the same box, so a box
// remembers what was sent (`sending`) and hears of every change (`typed`). Then only the sent words leave it.

/** Every box a person can type or choose in about a video. Each keeps what it holds until it is saved, with its video
 *  version, and keeps the screen when an agent wants to open something (`holding` in app.js). A new box is added here;
 *  tests/typed-words-browser.mjs takes each one through the same steps.
 *  comment: the box for a new comment, with its labels and time. edit, reply, labels: the editors in the comment list.
 *  note: the text panel's box on a comment that is open there. request: the same box on chosen words. */
export const BOXES=['comment','edit','reply','labels','note','request'];

/** A box's words on their way to the store. replaced: the box no longer starts with them, so what it holds is newer. */
export const sending=value=>({value,replaced:false});
export function typed(sent,value){if(sent&&!value.startsWith(sent.value))sent.replaced=true;}
/** Saved: the words typed since. */
export function newer(sent,value){return sent.replaced?value:value.slice(sent.value.length).trimStart();}
/** Not saved: what was sent and what was typed since. */
export function giveBack(sent,value){return sent.replaced&&!value.includes(sent.value)?[sent.value,value].filter(text=>text.trim()).join('\n'):value;}
