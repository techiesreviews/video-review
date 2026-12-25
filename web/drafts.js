// Words that are typed but not saved yet. While a save runs, a person can go on typing in the same box, so a box
// remembers what was sent (`sending`) and hears of every change (`typed`). Then only the sent words leave it.

/** Every box a person can type or choose in about a video. Each keeps what it holds until it is saved, with its video
 *  version, keeps the screen when an agent wants to open something (`holding` in app.js), and comes back when the page
 *  loads again (`draftsNow` in app.js). A new box is added here;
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

/** What the boxes of this tab hold, kept so that loading the page again brings it back. storage is the tab's own
 *  (sessionStorage); nothing of it is sent anywhere. Full or blocked storage keeps what it has, and the boxes work on
 *  without it. A duplicated tab starts with a copy of that storage, so the words carry the id of their tab, and a page
 *  holds the lock (navigator.locks) of its tab's id while it is open. */
export function keptDrafts(storage,key,locks){
  let last,tab;
  const read=()=>{try{return JSON.parse(storage.getItem(key))??{};}catch{return {};}}; // Unreadable: as if nothing was kept.
  /** True once the lock is this page's, for as long as the page lives; false when another page keeps it. */
  const hold=(id,options={})=>new Promise(done=>{locks.request(`${key}:${id}`,options,lock=>{done(!!lock);return lock&&new Promise(()=>{});}).catch(error=>done(error.name==='TimeoutError'?false:null));});
  return {
    read,
    /** The kept words, when they are this tab's own: loaded again, or opened again after it was closed. The page before a
     *  reload lets go of its lock as it leaves, so that is waited for. Any other page asks once and never queues: a
     *  duplicate that waited would get the words when the original loads again. A lock that stays taken is the
     *  original's of this duplicate, which starts empty. Without locks nobody can tell, and the words come back. */
    async claim(reloaded=false){
      const kept=read();if(!locks)return kept;
      const mine=kept.tab?await hold(kept.tab,reloaded?{signal:AbortSignal.timeout(2000)}:{ifAvailable:true}):null;
      if(mine){tab=kept.tab;return kept;}
      tab=crypto.randomUUID();hold(tab);
      if(mine===false){storage.removeItem(key);return {};}
      return kept;
    },
    /** drafts: lists by kind; all empty clears it. */
    save(drafts){
      const text=Object.values(drafts).some(list=>list.length)?JSON.stringify({...drafts,tab}):null;if(text===last)return;
      try{text===null?storage.removeItem(key):storage.setItem(key,text);last=text;}catch{} // The next change tries again.
    },
  };
}
