import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const source=readFileSync(new URL('../web/backend.js',import.meta.url),'utf8');
// What each server says on a new connection. A server without playheadUpdates answers a token request without its id.
const OLD={type:'status',agents:[],waiting:false,connected:false},NEW={...OLD,playheadUpdates:true};

/** The relay of one tab with made-up connections and a clock that only moves when asked. */
function startRelay(channel={postMessage(){}}){
  const sockets=[],timers=new Map(),remoteRequests=new Map();
  const relay=runInNewContext(source.slice(source.indexOf('const relay={'),source.indexOf("  return {\n    mode:'browser'"))+';relay',{
    crypto,location:{},events:{},channel,remoteRequests,contextState:()=>({videos:[]}),
    WebSocket:class {readyState=1;sent=[];constructor(){sockets.push(this);}send(text){this.sent.push(JSON.parse(text));}close(){this.readyState=2;}},
    setTimeout(fn,ms){const timer={};timers.set(timer,{fn,ms});return timer;},clearTimeout(timer){timers.delete(timer);}
  });
  relay.owner=true;relay.open();
  const requests=ws=>ws.sent.filter(m=>m.type==='create-token');
  return {relay,sockets,timers,remoteRequests,requests,
    say:(ws,msg)=>ws.onmessage({data:JSON.stringify(msg)}),
    drop(ws){ws.readyState=3;ws.onclose();},
    run(ms){for(const [timer,{fn,ms:at}] of [...timers])if(at===ms){timers.delete(timer);fn();}},
    /** 'waiting' while the attempt has no answer yet. */
    async outcome(attempt){return Promise.race([attempt.then(token=>token,error=>error.message),new Promise(done=>setImmediate(done,'waiting'))]);}};
}
const TIMEOUT=8000,NO_ANSWER='No answer from Video Review. Try again.',RECONNECTING=/Reconnecting to Video Review/;

test('the owner shares a pending connection and matches each answer',async()=>{
  const {relay,sockets:[ws],timers,requests,say,run}=startRelay();
  await say(ws,NEW);
  const first=relay.connect(),second=relay.connect();
  assert.equal(requests(ws).length,1);
  await say(ws,{type:'token',id:requests(ws)[0].id,token:'first'});
  assert.deepEqual(await Promise.all([first,second]),['first','first']);
  assert.equal(timers.size,0);
  const late=relay.connect();
  run(TIMEOUT);
  await assert.rejects(late,/try again/i);
  const retry=relay.connect(),[,old,next]=requests(ws);
  await say(ws,{type:'token',id:old.id,token:'late'});await say(ws,{type:'token',id:next.id,token:'second'});
  assert.equal(await retry,'second');
});

test('the server before this version answers without an id, and its answer counts',async()=>{
  const {relay,sockets,say,outcome}=startRelay();
  await say(sockets[0],OLD);
  for(const token of ['first','second']){
    const attempt=relay.connect();
    await say(sockets[0],{type:'token',token});await say(sockets[0],{...OLD,waiting:true});
    assert.equal(await outcome(attempt),token);
  }
  assert.equal(sockets.length,1);
});

test('an answer without an id does not count from a new server, or before the server has said what it is',async()=>{
  for(const statuses of [[NEW],[],[NEW,OLD],[OLD,NEW]]){
    const {relay,sockets:[ws],requests,say,outcome}=startRelay();
    const attempt=relay.connect();
    for(const status of statuses)await say(ws,status);
    await say(ws,{type:'token',token:'no id'});
    assert.equal(await outcome(attempt),'waiting');
    await say(ws,{type:'token',id:requests(ws)[0].id,token:'mine'});
    assert.equal(await outcome(attempt),'mine');
  }
});

test('an answer with another id never counts, also not from the old server',async()=>{
  for(const status of [OLD,NEW])for(const id of ['another',null,'']){
    const {relay,sockets:[ws],say,outcome}=startRelay();
    await say(ws,status);
    const attempt=relay.connect();
    await say(ws,{type:'token',id,token:'other'});
    assert.equal(await outcome(attempt),'waiting');
  }
});

test('after a reconnect the new connection says itself which server it has',async()=>{
  for(const [before,after,expected] of [[OLD,NEW,'waiting'],[NEW,OLD,'no id'],[OLD,null,'waiting'],[NEW,null,'waiting']]){
    const {relay,sockets,say,drop,run,outcome}=startRelay();
    await say(sockets[0],before);
    drop(sockets[0]);run(1000);
    if(after)await say(sockets[1],after);
    const attempt=relay.connect();
    await say(sockets[1],{type:'token',token:'no id'});
    assert.equal(await outcome(attempt),expected);
  }
});

test('a late answer from the old server never completes the next attempt',async()=>{
  const {relay,sockets,requests,say,run,outcome}=startRelay();
  await say(sockets[0],OLD);
  const first=relay.connect();
  run(TIMEOUT);
  assert.equal(await outcome(first),NO_ANSWER);
  assert.deepEqual([sockets.length,sockets[0].readyState],[2,2]);
  await say(sockets[1],OLD);
  const retry=relay.connect();
  await say(sockets[0],{type:'token',token:'late'});
  assert.equal(await outcome(retry),'waiting');
  await say(sockets[1],{type:'token',token:'mine'});
  assert.equal(await outcome(retry),'mine');
  assert.deepEqual([requests(sockets[0]).length,requests(sockets[1]).length],[1,1]);
});

test('without an answer only a known new server keeps its connection',async()=>{
  for(const [status,sockets] of [[NEW,1],[OLD,2],[null,2]]){
    const tab=startRelay();
    if(status)await tab.say(tab.sockets[0],status);
    const attempt=tab.relay.connect();
    tab.run(TIMEOUT);
    assert.equal(await tab.outcome(attempt),NO_ANSWER);
    assert.equal(tab.sockets.length,sockets);
  }
});

test('a connection that is still opening takes no request, and closing the old one changes nothing',async()=>{
  const {relay,sockets,say,drop,run,outcome}=startRelay();
  await say(sockets[0],OLD);
  const first=relay.connect();
  run(TIMEOUT);await outcome(first);
  sockets[1].readyState=0;
  await assert.rejects(relay.connect(),RECONNECTING);
  drop(sockets[0]);
  assert.equal(relay.ws,sockets[1]);
  sockets[1].readyState=1;await say(sockets[1],OLD);
  const retry=relay.connect();
  await say(sockets[1],{type:'token',token:'mine'});
  assert.equal(await outcome(retry),'mine');
});

test('a request from a lost connection takes no answer from the next one, and leaves it open',async()=>{
  const {relay,sockets,say,drop,run,outcome}=startRelay();
  await say(sockets[0],OLD);
  const attempt=relay.connect();
  drop(sockets[0]);run(1000);await say(sockets[1],OLD);
  await say(sockets[0],{type:'token',token:'old connection'});await say(sockets[1],{type:'token',token:'new connection'});
  assert.equal(await outcome(attempt),'waiting');
  run(TIMEOUT);
  assert.equal(await outcome(attempt),NO_ANSWER);
  assert.equal(sockets.length,2);
  const retry=relay.connect();
  await say(sockets[1],{type:'token',token:'mine'});
  assert.equal(await outcome(retry),'mine');
});

test('a second tab asks through the first, and both get the one answer of the old server',async()=>{
  const posted=[],{relay,sockets:[ws],requests,say,outcome}=startRelay();
  const follower=startRelay({postMessage:m=>posted.push(m)});
  follower.relay.owner=false;
  await say(ws,OLD);
  const mine=relay.connect(),theirs=follower.relay.connect();
  assert.equal(posted.at(-1).method,'connect');
  relay.connect().then(token=>follower.remoteRequests.get(posted.at(-1).id).resolve(token),()=>{});
  assert.equal(requests(ws).length,1);
  await say(ws,{type:'token',token:'shared'});
  assert.deepEqual([await outcome(mine),await outcome(theirs)],['shared','shared']);
  assert.equal(requests(follower.sockets[0]).length,0);
});
