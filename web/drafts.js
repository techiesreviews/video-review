// Words that are typed but not saved yet. While a save runs, a person can go on typing in the same box, so a box
// remembers what was sent (`sending`) and hears of every change (`typed`). Then only the sent words leave it.

/** A box's words on their way to the store. replaced: the box no longer starts with them, so what it holds is newer. */
export const sending=value=>({value,replaced:false});
export function typed(sent,value){if(sent&&!value.startsWith(sent.value))sent.replaced=true;}
/** Saved: the words typed since. */
export function newer(sent,value){return sent.replaced?value:value.slice(sent.value.length).trimStart();}
/** Not saved: what was sent and what was typed since. */
export function giveBack(sent,value){return sent.replaced&&!value.includes(sent.value)?[sent.value,value].filter(text=>text.trim()).join('\n'):value;}
