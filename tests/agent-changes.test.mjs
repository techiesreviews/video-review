// What an agent hears about its changes on the hosted app when the reviewer's tab needs longer than one answer may take:
// the end result is kept for it, and a change that failed later is not a secret. The tab here is a stand-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';

registerHooks({resolve(specifier,context,next){if(specifier==='cloudflare:workers')return {url:'data:text/javascript,export class DurableObject{constructor(ctx,env){this.ctx=ctx;this.env=env;}}',shortCircuit:true};return next(specifier,context);}});
const {ReviewSession}=await import('../cloud/worker.js');
const ORIGIN='https://video.example',words={words:[{id:'w',text:'Hello',startMs:0,endMs:500}]};
async function sha(text){const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));return [...new Uint8Array(digest)].map(b=>b.toString(16).padStart(2,'0')).join('');}
const realTimeout=setTimeout,realClearTimeout=clearTimeout,settle=()=>new Promise(done=>realTimeout(done,15)); // Token hashes are made off the main thread, so the mocked clock does not cover them.

let tools;
async function setup(t){
  t.mock.timers.enable({apis:['setTimeout','Date'],now:1_800_000_000_000});
  const video={id:'v',title:'V',label:'V',fps:30,durationMs:1000};
  const stored=new Map([['tokens',await Promise.all(['one','two'].map(async s=>({hash:await sha(s),createdAt:Date.now(),usedAt:1,lastSeen:Date.now()})))],['context',{videos:[video,{...video,id:'w'}],comments:[],view:null,at:0}]]);
  let onOperation;
  const requests=[],ops=[],tab={deserializeAttachment:()=>({authed:true}),send(text){const msg=JSON.parse(text);if(msg.type==='op'){ops.push(msg.op);onOperation?.();}if(msg.type==='need-context')requests.push(msg.snapshot);}};
  const storage={get:async key=>structuredClone(stored.get(key)),put:async(key,value)=>{stored.set(key,structuredClone(value));},delete:async keys=>{for(const key of [].concat(keys))stored.delete(key);}};
  const session=new ReviewSession({storage,getWebSockets:()=>[tab]},{});let n=0;
  const says=async msg=>{await session.webSocketMessage(tab,JSON.stringify(msg));await settle();};
  const call=async(name,args,agent='one')=>{const {response}=await session.mcp({jsonrpc:'2.0',id:++n,method:'tools/call',params:{name,arguments:args}},agent,ORIGIN);
    const {content,isError}=response.result;return {isError:!!isError,said:content[0].text,extra:content.slice(1).map(c=>c.text).join('\n'),get json(){return JSON.parse(content[0].text);}};};
  /** A change the tab does not answer in time. */
  const slow=async(name,args,agent)=>{
    const before=ops.length;
    // Wait for the real token hash and delivery before advancing the worker's clock.
    const delivered=new Promise(resolve=>{onOperation=resolve;});
    const answer=call(name,args,agent);
    let timer;
    try{
      await Promise.race([delivered,answer,new Promise(resolve=>{timer=realTimeout(resolve,3000);})]);
      assert.equal(ops.length,before+1,'the change reached the tab');
    }finally{realClearTimeout(timer);onOperation=undefined;}
    t.mock.timers.tick(10_000);return answer;
  };
  tools=async()=>(await session.mcp({jsonrpc:'2.0',id:++n,method:'tools/list'},'one',ORIGIN)).response.result.tools;
  return {stored,requests,ops,says,call,slow,finish:(op,answer)=>says({type:'op-result',id:op.id,...answer})};
}
const render={videoId:'v',durationMs:900};

test('a change that takes long can be asked for its end result',async t=>{
  const {ops,slow,call,finish}=await setup(t),first=(await slow('set_transcript',{videoId:'v',transcript:words})).json;
  assert.equal(first.status,'pending');assert.match(first.note,/get_change/);
  assert.equal((await call('get_change',{changeId:first.changeId,waitSeconds:0})).json.status,'pending');
  const waiting=call('get_change',{changeId:first.changeId});await settle();
  await finish(ops[0],{ok:true,result:{videoId:'v',words:1}});
  assert.deepEqual((await waiting).json,{changeId:first.changeId,status:'applied',videoId:'v',words:1});
  assert.equal((await call('list_videos',{})).extra,'','what the agent was told is not told again');
  const other=await call('get_change',{changeId:first.changeId},'two');assert.equal(other.isError,true,'another agent does not get it');
});

test('a change that fails after its answer is told with the next answer, once',async t=>{
  const {ops,slow,call,finish}=await setup(t),{changeId}=(await slow('add_comment',{videoId:'v',start:0,text:'Look'})).json;
  await finish(ops[0],{ok:false,error:'The reviewer removed this video.'});
  assert.equal((await call('list_videos',{},'two')).extra,'');
  const next=await call('list_videos',{});assert.equal(next.isError,false);assert.equal(next.json.tabOpen,true,'the answer itself stays as it was');
  assert.match(next.extra,/The reviewer removed this video\./);assert.match(next.extra,/add_comment/);assert.ok(next.extra.includes(changeId));
  assert.equal((await call('list_videos',{})).extra,'');
  assert.deepEqual((await call('get_change',{changeId})).json,{changeId,status:'failed',error:'The reviewer removed this video.'});
});

test('new words are not sent after a render that failed without the agent hearing it',async t=>{
  const {ops,slow,call,finish}=await setup(t);await slow('open_video',render);
  await finish(ops[0],{ok:false,error:'The file is another video.'});
  const refused=await call('set_transcript',{videoId:'v',transcript:words});
  assert.equal(refused.isError,true);assert.match(refused.said,/The file is another video\./);assert.match(refused.said,/open_video/);assert.equal(ops.length,1,'nothing went to the tab');
  const again=call('set_transcript',{videoId:'v',transcript:words});await settle();await finish(ops[1],{ok:true,result:{videoId:'v',words:1}});
  assert.equal((await again).json.status,'applied','the agent knows now, and may decide');
});

test('a change the tab never answers is told too, and so is an answer that comes even later',async t=>{
  const {ops,slow,call,finish}=await setup(t),{changeId}=(await slow('open_video',render)).json;
  t.mock.timers.tick(120_000);
  const told=await call('list_videos',{});assert.match(told.extra,/has not answered/);
  assert.equal((await call('get_change',{changeId,waitSeconds:0})).json.status,'no-answer');
  await finish(ops[0],{ok:true,result:{opened:'V'}});
  assert.match((await call('list_videos',{})).extra,/applied/);assert.equal((await call('get_change',{changeId})).json.opened,'V');
});

test('a change answered in time leaves no notice, and Disconnect forgets the rest',async t=>{
  const {stored,ops,slow,call,finish,says}=await setup(t);
  const quick=call('open_video',render);await settle();await finish(ops[0],{ok:true,result:{opened:'V'}});
  const answer=await quick;assert.deepEqual(answer.json,{status:'applied',opened:'V'});assert.equal(answer.extra,'');
  assert.equal((await call('list_videos',{})).extra,'');assert.deepEqual(stored.get('changes'),[]);
  await slow('open_video',render);assert.equal(stored.get('changes').length,1);
  await says({type:'disconnect'});assert.equal(stored.has('changes'),false);
  await finish(ops[1],{ok:false,error:'Late'});assert.equal(stored.get('changes')?.length??0,0);
});

test('a late answer that is too long to keep still says that the change was applied',async t=>{
  const {ops,slow,call,finish}=await setup(t),{changeId}=(await slow('get_transcript',{videoId:'v'})).json;
  await finish(ops[0],{ok:true,result:{videoId:'v',transcript:{words:'w'.repeat(9000)}}});
  const {status,note,transcript}=(await call('get_change',{changeId})).json;
  assert.equal(status,'applied');assert.match(note,/too long to keep/);assert.equal(transcript,undefined);
});

test('the machine connection hears how its change ended after its token was renewed',async t=>{
  const {stored,ops,slow,call,finish}=await setup(t);stored.set('machine',{hash:await sha('old'),usedAt:1,lastSeen:Date.now()});
  const {changeId}=(await slow('open_video',render,'old')).json;stored.set('machine',{hash:await sha('new'),usedAt:1,lastSeen:Date.now()});
  await finish(ops[0],{ok:false,error:'The file is another video.'});
  assert.match((await call('list_videos',{},'new')).extra,/The file is another video\./);assert.equal((await call('get_change',{changeId},'new')).json.status,'failed');
});

test('a waiting time that is not a number counts as none given',async t=>{
  const {slow,call}=await setup(t),{changeId}=(await slow('open_video',render)).json;let answered=false;
  const waiting=call('get_change',{changeId,waitSeconds:'soon'}).then(answer=>{answered=true;return answer;});await settle();
  t.mock.timers.tick(24_000);await settle();assert.equal(answered,false);
  t.mock.timers.tick(1_000);assert.equal((await waiting).json.status,'pending');
});

test('the last fifty results are kept, and the tool and its answer say so',async t=>{
  const {slow,call}=await setup(t),sent=[];
  for(let i=0;i<51;i++){if(i&&i%10===0)t.mock.timers.tick(120_000);sent.push((await slow('add_comment',{videoId:'v',start:0,text:'Look '+i})).json.changeId);}
  assert.equal((await call('get_change',{changeId:sent[1],waitSeconds:0})).isError,false);
  const gone=await call('get_change',{changeId:sent[0],waitSeconds:0});assert.equal(gone.isError,true);assert.match(gone.said,/last 50/);
  assert.match((await tools()).find(tool=>tool.name==='get_change').description,/last 50/);
});

test('playhead updates belong only to the accepted review and never renew it',async t=>{
  const {stored,requests,says,call}=await setup(t);
  const state={...stored.get('context'),view:{videoId:'v',playheadMs:0}};
  const snapshot=crypto.randomUUID();
  await says({type:'context',snapshot,state});
  const shared=stored.get('context').at;
  t.mock.timers.tick(1000);
  const seek={type:'playhead',snapshot,playheadMs:123.9};
  await says(seek);
  assert.equal(stored.get('context').view.playheadMs,124);
  assert.equal((await call('list_videos',{})).json.sharedAt,new Date(shared).toISOString());
  assert.deepEqual(requests,[]);
  const rejected=crypto.randomUUID();
  await says({type:'context',snapshot:rejected,state:{...state,comments:['x'.repeat(2_000_001)]}});
  await says({...seek,snapshot:rejected,playheadMs:999});
  assert.equal(stored.get('context').view.playheadMs,124);
  await says({type:'context',snapshot:crypto.randomUUID(),state});
  await says(seek);
  assert.equal(stored.get('context').view.playheadMs,0);
  await says({type:'context',snapshot,state});
  assert.deepEqual(requests,[rejected,snapshot]);
  const tokens=stored.get('tokens');
  t.mock.timers.tick(8*24*60*60*1000);
  await says(seek);
  assert.equal(stored.has('context'),false);
  stored.set('tokens',tokens.map(token=>({...token,createdAt:Date.now()})));
  await says({type:'context',snapshot,state});
  assert.ok(stored.has('context'));
  await says({type:'disconnect'});
  await says(seek);
  assert.equal(stored.has('context'),false);
});
