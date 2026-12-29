import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const source=readFileSync(new URL('../web/backend.js',import.meta.url),'utf8');
// What each server says on a new connection. A server without playheadUpdates answers a token request without its id.
const OLD={type:'status',agents:[],waiting:false,connected:false},NEW={...OLD,playheadUpdates:true};

/** The relay of one tab with made-up connections and a clock that only moves when asked. */
function startRelay(channel={postMessage(){}},runAgentOp){
  const sockets=[],timers=new Map(),remoteRequests=new Map(),view={videoId:'v',playheadMs:0};
  const relay=runInNewContext(source.slice(source.indexOf('const NO_ANSWER='),source.indexOf("  return {\n    mode:'browser'"))+';relay',{
    crypto,location:{},events:{},channel,remoteRequests,runAgentOp,performance:{now:()=>0},state:{},view,contextState:()=>({videos:[],view:{...view}}),
    WebSocket:class {readyState=1;sent=[];constructor(){sockets.push(this);}send(text){this.sent.push(JSON.parse(text));}close(){this.readyState=2;}},
    setTimeout(fn,ms){const timer={};timers.set(timer,{fn,ms});return timer;},clearTimeout(timer){timers.delete(timer);}
  });
  relay.owner=true;relay.open();
  const requests=ws=>ws.sent.filter(m=>m.type==='create-token');
  return {relay,sockets,timers,remoteRequests,requests,
    seek(ms){view.playheadMs=ms;relay.share(false,true);},
    say:(ws,msg)=>ws.onmessage({data:JSON.stringify(msg)}),
    drop(ws){ws.readyState=3;ws.onclose();},
    run(ms){for(const [timer,{fn,ms:at}] of [...timers])if(at===ms){timers.delete(timer);fn();}},
    /** 'waiting' while the attempt has no answer yet. */
    async outcome(attempt){return Promise.race([attempt.then(token=>token,error=>error.message),new Promise(done=>setImmediate(done,'waiting'))]);}};
}
const TIMEOUT=8000,SETTLED=10000,NO_ANSWER='No answer from Video Review. Try again.',RECONNECTING=/Reconnecting to Video Review/;

test('the owner shares a pending connection and matches each answer',async()=>{
  const {relay,sockets,timers,requests,say,run}=startRelay(),[ws]=sockets;
  await say(ws,NEW);
  const first=relay.connect(),second=relay.connect();
  assert.equal(requests(ws).length,1);
  await say(ws,{type:'token',id:requests(ws)[0].id,token:'first'});
  assert.deepEqual(await Promise.all([first,second]),['first','first']);
  assert.equal(timers.size,0);
  const late=relay.connect();
  run(TIMEOUT);
  await assert.rejects(late,/try again/i);
  const next=sockets[1];
  await say(next,NEW);
  const retry=relay.connect();
  await say(ws,{type:'token',id:requests(ws)[1].id,token:'late'});await say(next,{type:'token',id:requests(next)[0].id,token:'second'});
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

test('an answer without an id counts only from a server that has always been the older one; otherwise a new connection asks again',async()=>{
  for(const statuses of [[NEW],[],[NEW,OLD],[OLD,NEW],[OLD,NEW,OLD]]){
    const {relay,sockets,requests,say,outcome}=startRelay();
    for(const status of statuses)await say(sockets[0],status);
    const attempt=relay.connect();
    await say(sockets[0],{type:'token',token:'no id'});
    assert.equal(await outcome(attempt),NO_ANSWER);
    assert.deepEqual([sockets.length,sockets[0].readyState],[2,2]);
    // The status of the new connection settles it, also when more answers still come in on the old one.
    await say(sockets[1],OLD);
    const retry=relay.connect();
    await say(sockets[0],{type:'token',token:'no id'});await say(sockets[0],{type:'token',id:requests(sockets[1])[0].id,token:'wrong connection'});
    assert.equal(await outcome(retry),'waiting');
    await say(sockets[1],{type:'token',token:'mine'});
    assert.equal(await outcome(retry),'mine');
    assert.equal(sockets.length,2);
  }
});

test('a server that changes under an open connection fails one try at most',async()=>{
  // Back to the older server: its answer comes before its status, and no hello follows.
  const back=startRelay();
  await back.say(back.sockets[0],NEW);
  const failed=back.relay.connect();
  await back.say(back.sockets[0],{type:'token',token:'before the status'});await back.say(back.sockets[0],{...OLD,waiting:true});
  assert.equal(await back.outcome(failed),NO_ANSWER);
  await back.say(back.sockets[1],OLD);
  for(const token of ['second try','third try']){
    const attempt=back.relay.connect();
    await back.say(back.sockets[1],{type:'token',token});await back.say(back.sockets[1],{...OLD,waiting:true});
    assert.equal(await back.outcome(attempt),token);
  }
  assert.equal(back.sockets.length,2);
  // On to the newer server: it answers with the id.
  const on=startRelay();
  await on.say(on.sockets[0],OLD);
  for(const token of ['first try','second try']){
    const attempt=on.relay.connect();
    await on.say(on.sockets[0],{type:'token',id:on.requests(on.sockets[0]).at(-1).id,token});await on.say(on.sockets[0],{...NEW,waiting:true});
    assert.equal(await on.outcome(attempt),token);
  }
  assert.equal(on.sockets.length,1);
});

test('an answer without an id that nobody waits for never helps a later try',async()=>{
  for(const [status,sockets] of [[OLD,1],[NEW,2]]){
    const tab=startRelay();
    await tab.say(tab.sockets[0],status);
    await tab.say(tab.sockets[0],{type:'token',token:'nobody asked'});
    assert.equal(tab.sockets.length,sockets);
    const ws=tab.sockets.at(-1);await tab.say(ws,status);
    const attempt=tab.relay.connect();
    assert.equal(await tab.outcome(attempt),'waiting');
    await tab.say(ws,{type:'token',id:tab.requests(ws)[0].id,token:'mine'});
    assert.equal(await tab.outcome(attempt),'mine');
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
  for(const [before,after,expected] of [[OLD,NEW,NO_ANSWER],[NEW,OLD,'no id'],[OLD,null,NO_ANSWER],[NEW,null,NO_ANSWER]]){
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

test('every request without an answer gets a new connection',async()=>{
  for(const status of [NEW,OLD,null]){
    const tab=startRelay();
    if(status)await tab.say(tab.sockets[0],status);
    const attempt=tab.relay.connect();
    tab.run(TIMEOUT);
    assert.equal(await tab.outcome(attempt),NO_ANSWER);
    assert.deepEqual([tab.sockets.length,tab.sockets[0].readyState],[2,2]);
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

test('an agent\'s change that is busy while the connection is replaced gets one answer, on the new connection',async()=>{
  for(const status of [OLD,NEW]){
    let finish,runs=0;
    const tab=startRelay(undefined,()=>{runs++;return new Promise(done=>{finish=done;});}),[ws]=tab.sockets;
    await tab.say(ws,status);
    const busy=tab.say(ws,{type:'op',op:{id:'op-1'}});
    const attempt=tab.relay.connect();
    tab.run(TIMEOUT);
    assert.equal(await tab.outcome(attempt),NO_ANSWER);
    finish({ok:true,result:'done'});await busy;
    const answers=socket=>socket.sent.filter(m=>m.type==='op-result');
    assert.deepEqual(tab.sockets.map(socket=>answers(socket).length),[0,0],'waits for the new server to know this tab');
    await tab.say(tab.sockets[1],status);await tab.say(tab.sockets[1],status);
    assert.equal(answers(ws).length,0);
    assert.deepEqual(answers(tab.sockets[1]),[{type:'op-result',id:'op-1',ok:true,result:'done'}]);
    assert.equal(runs,1);
  }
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

test('the position reaches the agent also when the older server came back under an open connection',async()=>{
  const {sockets:[ws],timers,say,seek,run}=startRelay();
  await say(ws,{...NEW,connected:true});
  assert.equal(ws.sent.at(-1).type,'context');
  seek(1000);run(150);
  // The older server skips this short message. No status, edit or other seek follows.
  assert.deepEqual([ws.sent.at(-1).type,ws.sent.at(-1).playheadMs],['playhead',1000]);
  seek(2000);run(SETTLED);
  assert.equal(ws.sent.at(-1).playheadMs,1000,'a new seek starts the wait again');
  run(150);run(SETTLED);
  assert.deepEqual([ws.sent.at(-1).type,ws.sent.at(-1).state.view.playheadMs],['context',2000]);
  assert.equal(timers.size,0,'once is enough');
  const sent=ws.sent.length;
  seek(3000);run(150);
  await say(ws,{...OLD,connected:true});
  assert.equal(ws.sent.at(-1).state.view.playheadMs,3000,'a late status sends the position at once');
  run(SETTLED);seek(4000);run(150);
  assert.deepEqual(ws.sent.slice(sent).map(m=>m.type),['playhead','context','context']);
});

/** One tab that an agent reads, on a clock that only moves when asked. */
function review(status={...NEW,connected:true}){
  let now=0,count=0;
  const timers=new Map(),sockets=[],log=[],view={videoId:'v',playheadMs:0};
  const page={crypto,performance:{now:()=>now},location:{},events:{},channel:{postMessage(){}},remoteRequests:new Map(),state:{notes:[]},view,
    contextState:()=>({videos:[],notes:[...page.state.notes],view:{...view}}),
    WebSocket:class {readyState=1;constructor(){sockets.push(this);}send(text){log.push({at:now,ws:this,...JSON.parse(text)});}close(){this.readyState=2;}},
    setTimeout(fn,ms){timers.set(++count,{fn,at:now+ms});return count;},clearTimeout(id){timers.delete(id);}};
  const relay=runInNewContext(source.slice(source.indexOf('const NO_ANSWER='),source.indexOf("  return {\n    mode:'browser'"))+';relay',page);
  const run=ms=>{for(const end=now+ms;;){const [id,next]=[...timers].filter(([,t])=>t.at<=end).sort(([,a],[,b])=>a.at-b.at)[0]||[];if(!id){now=end;return;}timers.delete(id);now=Math.max(now,next.at);next.fn();}};
  const say=msg=>sockets.at(-1).onmessage({data:JSON.stringify(msg)});
  const full=()=>log.filter(m=>m.type==='context'),short=()=>log.filter(m=>m.type==='playhead');
  relay.owner=true;relay.open();say(status);
  return {relay,sockets,log,run,say,full,short,read:()=>full().at(-1).state,
    seek(playheadMs,videoId='v'){Object.assign(view,{playheadMs,videoId});relay.share(false,true);},
    note(text){page.state={notes:[...page.state.notes,text]};relay.share();},
    /** Seeks every `gap` ms for `ms`; gives the longest time the older server had an old position. */
    scrub(gap,ms){let oldSince=null,worst=0;
      for(const end=now+ms;now<end;){this.seek(view.playheadMs+1);oldSince??=now;const sent=full().length;run(gap);
        if(full().length>sent){worst=Math.max(worst,full().at(-1).at-oldSince);oldSince=this.read().view.playheadMs===view.playheadMs?null:full().at(-1).at;}}
      return Math.max(worst,oldSince===null?0:now-oldSince);}};
}

test('however fast the seeks come, an older server is never more than 30 seconds behind, with few full messages',()=>{
  for(const [gap,ms,most] of [[50,31000,1],[50,120000,4],[149,120000,4],[500,120000,4],[3000,120000,4],[9999,120000,4],[15000,120000,8]]){
    const tab=review();
    assert.equal(tab.full().length,1);
    const worst=tab.scrub(gap,ms),during=tab.full().length-1,where=`every ${gap} ms for ${ms/1000} s`;
    assert.ok(worst<=30000,`${where}: ${worst} ms behind`);
    assert.ok(during>=1&&during<=most,`${where}: ${during} full messages`);
    const last=tab.seek(777)??777;
    tab.run(10150);
    assert.equal(tab.read().view.playheadMs,last,where);
    const sent=tab.log.length;tab.run(600000);
    assert.equal(tab.log.length,sent,`${where}: quiet afterwards`);
  }
});

test('a server known as older gets every seek at once as a full message, and nothing extra',()=>{
  // It ignores short messages. The page that was live before works the same way.
  const tab=review({...OLD,connected:true});
  assert.ok(tab.scrub(500,120000)<=150);
  assert.deepEqual([tab.full().length-1,tab.short().length],[240,0]);
  tab.run(600000);
  assert.equal(tab.full().length-1,240);
  // Seeks without a pause still wait for the deadline.
  const fast=review({...OLD,connected:true});
  assert.ok(fast.scrub(50,120000)<=30000);
  assert.deepEqual([fast.full().length-1,fast.short().length],[4,0]);
});

test('a server that asks for the whole state gets it once, and the wait starts afresh',()=>{
  const tab=review();
  tab.seek(1);tab.run(150);
  const {snapshot}=tab.short().at(-1);
  tab.run(5000);tab.say({type:'need-context',snapshot});
  assert.deepEqual([tab.full().length,tab.read().view.playheadMs],[2,1]);
  tab.say({type:'need-context',snapshot});
  assert.equal(tab.full().length,2,'an old question gets no second answer');
  tab.run(60000);
  assert.deepEqual([tab.full().length,tab.short().length],[2,1]);
  // The next deadline counts from the next seek, not from the one before the question.
  const from=tab.log.length;
  assert.ok(tab.scrub(500,29500)<=30000);
  assert.ok(tab.log.slice(from).every(m=>m.type==='playhead'));
  assert.ok(tab.scrub(500,1000)<=30000);
  assert.equal(tab.full().length,3);
});

test('one seek sends one short message and, once it is quiet, one full message, also long after the last one',()=>{
  const tab=review();
  for(let i=1;i<4;i++){
    tab.run(600000);tab.seek(i);tab.run(9000);
    assert.deepEqual([tab.short().length,tab.full().length],[i,i]);
    tab.run(600000);
    assert.deepEqual([tab.short().length,tab.full().length],[i,i+1]);
  }
});

test('an edit reaches the agent during seeks without a pause, and another video at once',()=>{
  const tab=review();
  tab.seek(1);tab.note('Keep this');
  assert.ok(tab.scrub(50,31000)<=30000);
  assert.deepEqual(tab.read().notes,['Keep this']);
  tab.note('And this');tab.run(150);
  assert.deepEqual(tab.read().notes,['Keep this','And this']);
  tab.seek(5000);tab.run(200);tab.seek(20,'w');tab.run(150);
  const sent=tab.log.length;
  assert.deepEqual(tab.read().view,{videoId:'w',playheadMs:20});
  tab.run(60000);
  assert.equal(tab.log.length,sent,'nothing late for the video before it');
});

test('nothing old goes out after a lost connection or a disconnected agent, and the limit starts afresh',()=>{
  const lost=review();
  lost.scrub(50,29900);
  const old=lost.sockets[0],sent=lost.log.length;
  old.readyState=3;old.onclose();lost.run(500);lost.seek(9000);lost.run(60000);
  assert.equal(lost.log.length,sent,'silent until the new server has said what it is');
  lost.say({...NEW,connected:true});
  assert.deepEqual([lost.log.length,lost.read().view.playheadMs,lost.log.at(-1).ws===lost.sockets.at(-1)],[sent+1,9000,true]);
  lost.seek(9001);lost.run(150);
  assert.equal(lost.log.at(-1).type,'playhead');
  const off=review();
  off.scrub(50,29900);off.say({...NEW,connected:false});
  const before=off.log.length;
  off.scrub(50,40000);off.run(60000);
  assert.equal(off.log.length,before);
  off.say({...NEW,connected:true});off.seek(5);off.run(150);
  assert.deepEqual(off.log.slice(before).map(m=>m.type),['context','playhead']);
});
