import test from 'node:test';
import assert from 'node:assert/strict';
import {giveBack,keptDrafts,newer,sending,typed} from '../web/drafts.js';

/** A box after these values were typed in it while its first words were on their way. */
function box(first,...values){const sent=sending(first);for(const value of values)typed(sent,value);return [sent,values.at(-1)??first];}

test('only the words that were sent leave the box',()=>{
  assert.equal(newer(...box('First')),'');
  assert.equal(newer(...box('First','First ','First then more')),'then more');
  assert.equal(newer(...box('First','','First')),'First','the same words typed again are new');
  assert.equal(newer(...box('First','Fir','First, but better')),'First, but better','rewritten words are all kept');
});
test('after a failed save the box holds what was sent and what was typed since',()=>{
  assert.equal(giveBack(...box('First')),'First');
  assert.equal(giveBack(...box('First','First then more')),'First then more');
  assert.equal(giveBack(...box('First','','Other')),'First\nOther');
  assert.equal(giveBack(...box('First','')),'First');
});
test('what the boxes hold is kept until it is empty, and storage that refuses is left alone',()=>{
  const items=new Map(),storage={getItem:key=>items.get(key)??null,setItem:(key,value)=>items.set(key,value),removeItem:key=>items.delete(key)};
  const drafts=keptDrafts(storage,'d'),words={comments:[{videoId:'v'}],editors:[]};
  assert.deepEqual(drafts.read(),{});drafts.save(words);assert.deepEqual(keptDrafts(storage,'d').read(),words);
  storage.setItem=()=>{throw Error('Full');};drafts.save({comments:[{videoId:'w'}],editors:[]});assert.deepEqual(drafts.read(),words,'what was kept stays');
  drafts.save({comments:[],editors:[]});assert.equal(items.size,0);
  items.set('d','not json');assert.deepEqual(drafts.read(),{});
  const blocked=keptDrafts(null,'d');blocked.save(words);assert.deepEqual(blocked.read(),{});
});
test('kept words come back when their tab is free, and stay with the original when it is not',async()=>{
  const start=answer=>{
    const items=new Map([['d',JSON.stringify({comments:[{videoId:'v'}],tab:'one'})]]),asked=[];
    const storage={getItem:key=>items.get(key)??null,setItem:(key,value)=>items.set(key,value),removeItem:key=>items.delete(key)};
    // As the browser does it: a lock that stays taken gives null at once with ifAvailable, and ends in a time-out without.
    const locks={request:async(name,options,run)=>{asked.push([name,options.ifAvailable?'at once':options.signal?'waits':'']);if(name==='d:one'&&answer==='taken'&&options.ifAvailable)return run(null);if(name==='d:one'&&answer)throw Object.assign(Error('No lock'),{name:answer==='taken'?'TimeoutError':answer});return run({name});}};
    return {items,asked,drafts:keptDrafts(storage,'d',locks)};
  };
  const tabOf=({items,drafts})=>{drafts.save({comments:[{videoId:'w'}]});return JSON.parse(items.get('d')).tab;};
  const free=start(null);assert.equal((await free.drafts.claim()).comments.length,1);assert.equal(tabOf(free),'one');
  for(const reloaded of [false,true]){
    const duplicate=start('taken');assert.deepEqual(await duplicate.drafts.claim(reloaded),{});assert.equal(duplicate.items.size,0);
    assert.notEqual(tabOf(duplicate),'one');assert.equal(duplicate.asked.length,2,'it holds a lock of its own');
    assert.equal(duplicate.asked[0][1],reloaded?'waits':'at once','only a page that loads again waits, for the page it was');
  }
  assert.equal((await start('SecurityError').drafts.claim()).comments.length,1,'locks that do not work cost no words');
});
