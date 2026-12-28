// The fleet's machine connection to the hosted worker (TOOLS-585): a protected admin route mints a machine
// token that does not count toward the five agent connections, is never pushed out by Connect agent, and is
// blocked by Disconnect until the reviewer chooses Connect agent again. Also when keys of both kinds expire.
// Everything here is a fake: no network, no Cloudflare, and the keys and the clock are made up for the test.
import test,{beforeEach,mock} from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';

registerHooks({resolve(specifier,context,next){if(specifier==='cloudflare:workers')return {url:'data:text/javascript,export class DurableObject{constructor(ctx,env){this.ctx=ctx;this.env=env;}}',shortCircuit:true};return next(specifier,context);}});
const {default:worker,ReviewSession}=await import('../cloud/worker.js');

const ORIGIN='https://video.example';
const SESSION='a'.repeat(64);
const DAY=86_400_000, WEEK=7*DAY, CUTOFF=Date.parse('2026-12-26T16:00:00Z');
beforeEach(()=>{mock.timers.reset();mock.timers.enable({apis:['Date'],now:CUTOFF+DAY});});
const later=ms=>mock.timers.setTime(Date.now()+ms);
const ADMIN='test-admin-key-0123456789abcdefghijklmnop';

// Every console line any test produces, so the last test can check no key or token was logged.
const logged=[];
for(const level of ['log','info','warn','error','debug']){const real=console[level];console[level]=(...args)=>{logged.push(args.map(String).join(' '));real.apply(console,args);};}
const secrets=new Set([ADMIN]);
const bodies=[];

function setup({adminKey=ADMIN,sessionHash=SESSION}={}){
  const stored=new Map();if(sessionHash)stored.set('hash',sessionHash);
  const tab={sent:[],send(text){this.sent.push(JSON.parse(text));},deserializeAttachment:()=>({authed:true}),serializeAttachment(){},close(){}};
  const storage={get:async key=>stored.get(key),put:async(key,value)=>{stored.set(key,value);},delete:async keys=>{for(const key of [].concat(keys))stored.delete(key);}};
  const sessions=new Map();
  const env={MACHINE_ADMIN_KEY:adminKey,SESSIONS:{idFromName:name=>name,get:id=>{if(!sessions.has(id))sessions.set(id,new ReviewSession({storage:id===SESSION?storage:{get:async()=>undefined,put:async()=>{},delete:async()=>{}},getWebSockets:()=>id===SESSION?[tab]:[]},env));return sessions.get(id);}}};
  const session=env.SESSIONS.get(SESSION);
  const send=async msg=>session.webSocketMessage(tab,JSON.stringify(msg));
  async function read(response){const text=await response.text();bodies.push(text);let json=null;try{json=JSON.parse(text);}catch{} // Safe to drop: a plain-text answer keeps json null and the test checks text.
    return {status:response.status,json,text,headers:response.headers};}
  return {
    stored,tab,env,session,
    async mint(key=ADMIN,body={session:SESSION},init={}){
      const headers={'Content-Type':'application/json',...(key===null?{}:{Authorization:`Bearer ${key}`}),...init.headers};
      const out=await read(await worker.fetch(new Request(`${ORIGIN}/api/machine-token`,{method:init.method||'POST',headers,body:init.method==='GET'?undefined:(init.raw??JSON.stringify(body))}),env));
      if(out.json?.token)secrets.add(out.json.token);
      return out;
    },
    async mcp(token,message={jsonrpc:'2.0',id:1,method:'tools/list'}){
      return read(await worker.fetch(new Request(`${ORIGIN}/mcp`,{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify(message)}),env));
    },
    /** Connect agent in the reviewer's tab: returns the new token. */
    async connect(){await send({type:'create-token'});const token=tab.sent.filter(m=>m.type==='token').at(-1).token;secrets.add(token);return token;},
    async disconnect(){await send({type:'disconnect'});},
    async shareContext(state){await send({type:'context',state});},
  };
}
test('hosted agent can read, add and replace labels through the reviewer tab',async()=>{
  const {session,connect,mcp,shareContext}=setup(),token=await connect();
  const tools=(await mcp(token)).json.result.tools;
  for(const name of ['add_comment','set_comment_labels']){
    assert.deepEqual(tools.find(t=>t.name===name).inputSchema.properties.labels.items.enum,['Edit','Graphics','Important','Music','SFX']);
  }
  const state={videos:[{id:'v',fps:30,durationMs:1000}],comments:[]};
  const {applyChange}=await import('../web/review-core.js');
  session.enqueue=async cmd=>applyChange(state,cmd);
  await shareContext(state);
  const added=await session.callTool('add_comment',{videoId:'v',start:500,text:'Mix',labels:['Music','SFX']});
  assert.deepEqual(added.labels,['Music','SFX']);
  await shareContext(state);
  const commentId=added.id;
  await session.callTool('set_comment_labels',{commentId,labels:['Important']});
  await shareContext(state);
  assert.deepEqual((await session.callTool('get_comment',{commentId})).comment.labels,['Important']);
  await assert.rejects(session.callTool('set_comment_labels',{commentId,labels:null}));
});

test('a label change by the reviewer reaches a watching agent once; a label change by an agent never does',async()=>{
  const {session,connect,shareContext}=setup();await connect();
  const {applyChange}=await import('../web/review-core.js');
  const state={videos:[{id:'v',label:'Cut',fps:30,durationMs:1000}],comments:[]};
  const wait=async()=>{await shareContext(state);return (await session.callTool('wait_for_comments',{waitSeconds:0})).comments;};
  const mine=applyChange(state,{action:'add',videoId:'v',startMs:100,text:'Mix',author:'you'},'2026-01-01T00:00:00.000Z');
  const agents=applyChange(state,{action:'add',videoId:'v',startMs:200,text:'Cut here?',author:'ai'},'2026-01-01T00:00:00.000Z');
  assert.deepEqual((await wait()).map(c=>c.id),[mine.id]);
  let hour=1;
  for(const c of [mine,agents]){
    applyChange(state,{action:'update',id:c.id,labels:['Music'],author:'you'},`2026-01-01T0${hour++}:00:00.000Z`);
    assert.deepEqual((await wait()).map(x=>[x.id,x.labels]),[[c.id,['Music']]]);
    assert.deepEqual(await wait(),[],'The same change is sent once');
  }
  session.enqueue=async cmd=>applyChange(state,cmd,'2026-01-01T09:00:00.000Z');
  await session.callTool('set_comment_labels',{commentId:mine.id,labels:['SFX']});
  assert.deepEqual(await wait(),[],'The agent does not hear its own change');
});

const initialize=name=>({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-06-18',clientInfo:{name}}});

test('a mint with the right admin key gives a machine token that works on /mcp',async()=>{
  const s=setup();
  const minted=await s.mint();
  assert.equal(minted.status,200);
  assert.equal(minted.json.status,'ok');
  assert.match(minted.json.token,new RegExp(`^vr_${SESSION}_[A-Za-z0-9_-]{43}$`));
  assert.equal(minted.headers.get('Cache-Control'),'no-store');
  const listed=await s.mcp(minted.json.token);
  assert.equal(listed.status,200);
  assert.ok(listed.json.result.tools.some(t=>t.name==='list_comments'));
});

test('a wrong, missing or unset admin key gets 401 and no token',async()=>{
  const s=setup();
  for(const key of ['wrong-key',ADMIN.slice(0,-1),ADMIN+'x','',null]){
    const out=await s.mint(key);
    assert.equal(out.status,401,`key ${JSON.stringify(key)}`);
    assert.deepEqual(out.json,{status:'unauthorized'});
  }
  for(const adminKey of [null,'','short-key']){
    const out=await setup({adminKey}).mint(adminKey||ADMIN);
    assert.equal(out.status,401,`server key ${JSON.stringify(adminKey)}`);
  }
  assert.equal(s.stored.get('machine'),undefined);
});

test('the admin route takes only a POST from no page or its own origin, for a session that exists',async()=>{
  const s=setup();
  assert.equal((await s.mint(ADMIN,{},{method:'GET'})).status,405);
  assert.equal((await s.mint(ADMIN,{session:SESSION},{headers:{Origin:'https://evil.example'}})).status,403);
  const bad=await s.mint(ADMIN,{session:'not-a-session'});
  assert.equal(bad.status,400);assert.deepEqual(bad.json,{status:'bad-request'});
  const unknown=await s.mint(ADMIN,{session:'b'.repeat(64)});
  assert.equal(unknown.status,404);assert.deepEqual(unknown.json,{status:'unknown-session'});
  const notJson=await s.mint(ADMIN,undefined,{raw:'not json',headers:{'Content-Type':'text/plain'}});
  assert.equal(notJson.status,400);assert.deepEqual(notJson.json,{status:'bad-request'});
  const own=await s.mint(ADMIN,{session:SESSION},{headers:{Origin:ORIGIN}});
  assert.equal(own.status,200,'a request from the worker\'s own origin is allowed');
});

test('a wrong machine key gets 401',async()=>{
  const s=setup();
  assert.equal((await s.mint()).status,200);
  const out=await s.mcp(`vr_${SESSION}_${'x'.repeat(43)}`);
  assert.equal(out.status,401);
});

test('two pending connections both work and carry their request ids',async()=>{
  const s=setup();
  for(const id of ['one','two'])await s.session.webSocketMessage(s.tab,JSON.stringify({type:'create-token',id}));
  const replies=s.tab.sent.filter(m=>m.type==='token');
  for(const reply of replies)assert.equal((await s.mcp(reply.token)).status,200);
  assert.deepEqual(replies.map(m=>m.id),['one','two']);
});

test('five Connect agent connections and a sixth leave the machine token working',async()=>{
  const s=setup();
  const machine=(await s.mint()).json.token;
  assert.equal((await s.mcp(machine,initialize('fleet'))).status,200);
  const tokens=[];
  for(let i=0;i<6;i++){const token=await s.connect();assert.equal((await s.mcp(token,initialize(`agent ${i}`))).status,200);tokens.push(token);}
  assert.equal((await s.mcp(tokens[0])).status,401,'the oldest normal connection is pushed out, as before');
  assert.equal((await s.mcp(tokens[5])).status,200);
  assert.equal((await s.mcp(machine)).status,200,'the machine token is never pushed out');
  const status=s.tab.sent.filter(m=>m.type==='status').at(-1);
  assert.ok(status.agents.some(a=>a.client==='fleet'),'the fleet shows as a connected agent');
});

test('with all five places taken, an unused prompt makes room before a connected agent',async()=>{
  const s=setup();
  const agents=[];
  for(let i=0;i<4;i++){const token=await s.connect();assert.equal((await s.mcp(token,initialize(`agent ${i}`))).status,200);agents.push(token);}
  const unused=await s.connect(),latest=await s.connect();
  assert.equal((await s.mcp(unused)).status,401);
  for(const token of [...agents,latest])assert.equal((await s.mcp(token)).status,200);
});

test('the machine token alone counts as connected: the tab shares its comments and the agent reads them',async()=>{
  const s=setup();
  const machine=(await s.mint()).json.token;
  assert.equal(s.tab.sent.filter(m=>m.type==='status').at(-1)?.connected??false,false,'not shown before the fleet uses it');
  await s.mcp(machine,initialize('fleet'));
  const status=s.tab.sent.filter(m=>m.type==='status').at(-1);
  assert.equal(status.connected,true);
  assert.deepEqual(status.agents.map(a=>a.client),['fleet']);
  await s.shareContext({videos:[],comments:[],view:null});
  assert.ok(s.stored.get('context'),'the tab\'s comments are kept for the machine agent');
});

test('Disconnect blocks the machine token until Connect agent, then a renew works again',async()=>{
  const s=setup();
  const before=(await s.mint()).json.token;
  await s.mcp(before,initialize('fleet'));
  await s.disconnect();
  const denied=await s.mcp(before);
  assert.equal(denied.status,401);
  assert.equal(s.tab.sent.filter(m=>m.type==='status').at(-1).connected,false);
  const blocked=await s.mint();
  assert.equal(blocked.status,409);assert.deepEqual(blocked.json,{status:'blocked'});
  assert.equal((await s.mcp(before)).status,401,'a blocked renew does not bring the old token back');
  await s.connect();
  const renewed=await s.mint();
  assert.equal(renewed.status,200);assert.equal(renewed.json.status,'ok');
  assert.equal((await s.mcp(renewed.json.token)).status,200);
  assert.equal((await s.mcp(before)).status,401,'the token from before Disconnect stays dead');
});

test('after Disconnect the tab no longer shares its comments with the machine connection',async()=>{
  const s=setup();
  const machine=(await s.mint()).json.token;
  await s.mcp(machine,initialize('fleet'));
  await s.shareContext({videos:[],comments:[],view:null});
  assert.ok(s.stored.get('context'));
  await s.disconnect();
  assert.equal(s.stored.get('context'),undefined,'Disconnect deletes what was shared');
  await s.shareContext({videos:[],comments:[],view:null});
  assert.equal(s.stored.get('context'),undefined,'nothing new is kept while the machine connection is blocked');
});

test('Disconnect before any machine token also blocks the first mint',async()=>{
  const s=setup();
  await s.disconnect();
  assert.equal((await s.mint()).status,409);
});

test('a renew replaces the machine token: the old one stops working',async()=>{
  const s=setup();
  const first=(await s.mint()).json.token,second=(await s.mint()).json.token;
  assert.notEqual(first,second);
  assert.equal((await s.mcp(first)).status,401);
  assert.equal((await s.mcp(second)).status,200);
});

test('a renew keeps a connected fleet shown as connected, under its name',async()=>{
  const s=setup();
  await s.mcp((await s.mint()).json.token,initialize('fleet'));
  const renewed=(await s.mint()).json.token;
  let status=s.tab.sent.filter(m=>m.type==='status').at(-1);
  assert.equal(status.connected,true,'the agent button does not go back to Connect agent on a renew');
  assert.deepEqual(status.agents.map(a=>a.client),['fleet']);
  await s.shareContext({videos:[],comments:[],view:null});
  assert.ok(s.stored.get('context'),'the tab keeps sharing across a renew');
  assert.equal((await s.mcp(renewed)).status,200);
  assert.equal(s.stored.get('machine').client,'fleet','a first call that is not initialize keeps the name');
});

const lastStatus=s=>s.tab.sent.filter(m=>m.type==='status').at(-1);
const SHARED={videos:[],comments:[],view:null};
const EXPIRED=/disconnected.*expired after 7 days without use.*Connect agent/;

test('a used key works until 7 days after its last use, and every use extends it',async()=>{
  const s=setup(),token=await s.connect();
  await s.mcp(token,initialize('agent'));
  for(let i=0;i<3;i++){later(WEEK-1000);assert.equal((await s.mcp(token)).status,200,`use ${i+1}, just under 7 days after the one before`);}
  later(WEEK+1000);
  const out=await s.mcp(token);
  assert.equal(out.status,401);assert.match(out.json.error.message,EXPIRED);
});

test('a key that was never used counts from when it was made',async()=>{
  const under=setup(),young=await under.connect();later(WEEK-1000);
  assert.equal((await under.mcp(young)).status,200);
  const over=setup(),old=await over.connect();later(WEEK+1000);
  assert.equal((await over.mcp(old)).status,401);
});

test('a call with an expired key does not bring it back',async()=>{
  const s=setup(),token=await s.connect();
  await s.mcp(token,initialize('agent'));later(WEEK+1000);
  for(const message of [initialize('agent'),undefined,undefined])assert.equal((await s.mcp(token,message)).status,401);
  assert.deepEqual(s.stored.get('tokens'),[],'it is gone from storage');
});

test('expired keys are not shown and take no place among the five',async()=>{
  const s=setup(),old=[];
  for(let i=0;i<4;i++){old.push(await s.connect());await s.mcp(old[i],initialize(`old ${i}`));}
  later(WEEK-DAY);
  const kept=await s.connect();await s.mcp(kept,initialize('kept'));
  later(DAY+1000);
  assert.deepEqual((await s.session.status()).agents.map(a=>a.client),['kept']);
  for(let i=0;i<4;i++)assert.equal((await s.mcp(await s.connect(),initialize(`new ${i}`))).status,200);
  assert.equal((await s.mcp(kept)).status,200,'the live key was not pushed out by expired ones');
  assert.equal(lastStatus(s).agents.length,5);
});

test('an expired key that was never used does not show as waiting',async()=>{
  const s=setup();await s.connect();
  assert.equal(lastStatus(s).waiting,true);
  later(WEEK+1000);
  const {agents,waiting,connected}=await s.session.status();
  assert.deepEqual({agents,waiting,connected},{agents:[],waiting:false,connected:false});
});

test('when the last key expires, what the tab shared is deleted, nothing new is kept and the tab hears it',async()=>{
  const s=setup(),token=await s.connect();
  await s.mcp(token,initialize('agent'));await s.shareContext(SHARED);
  assert.ok(s.stored.get('context'));
  later(WEEK+1000);
  await s.shareContext(SHARED);
  assert.equal(s.stored.get('context'),undefined);
  assert.equal(lastStatus(s).connected,false);
  const next=await s.connect();
  const listed=await s.mcp(next,{jsonrpc:'2.0',id:2,method:'tools/call',params:{name:'list_videos',arguments:{}}});
  assert.equal(JSON.parse(listed.json.result.content[0].text).available,false,'a new agent does not read the old context');
});

test('what the tab shared stays while another connection is live',async()=>{
  const s=setup(),token=await s.connect(),machine=(await s.mint()).json.token;
  await s.mcp(token,initialize('agent'));await s.shareContext(SHARED);
  later(DAY);await s.mcp(machine,initialize('fleet'));
  later(WEEK-1000);
  assert.equal((await s.mcp(token)).status,401);
  assert.ok(s.stored.get('context'));
  assert.deepEqual(lastStatus(s).agents.map(a=>a.client),['fleet']);
});

test('the machine token expires after 7 days without use, used or not, and a renew works',async()=>{
  for(const used of [true,false]){
    const s=setup(),before=(await s.mint()).json.token;
    if(used){await s.mcp(before,initialize('fleet'));later(WEEK-1000);assert.equal((await s.mcp(before)).status,200,'just under 7 days');await s.shareContext(SHARED);}
    later(WEEK+1000);
    const out=await s.mcp(before);
    assert.equal(out.status,401);assert.match(out.json.error.message,EXPIRED);
    assert.equal(s.stored.get('context'),undefined);
    const renewed=await s.mint();
    assert.equal(renewed.status,200,'expired is not blocked');
    assert.equal((await s.mcp(renewed.json.token,initialize('fleet'))).status,200);
    assert.deepEqual(lastStatus(s).agents.map(a=>a.client),['fleet']);
    assert.equal((await s.mcp(before)).status,401);
  }
});

test('a machine token renewed before it expired gets its own 7 days',async()=>{
  const s=setup();await s.mcp((await s.mint()).json.token,initialize('fleet'));
  later(WEEK-DAY);const renewed=(await s.mint()).json.token;
  later(WEEK-1000);assert.equal((await s.mcp(renewed)).status,200);
});

test('Disconnect still blocks the machine connection after more than 7 days',async()=>{
  const s=setup();await s.mcp((await s.mint()).json.token,initialize('fleet'));
  await s.disconnect();later(WEEK+DAY);
  assert.equal((await s.session.status()).connected,false);
  assert.equal((await s.mint()).status,409);
});

test('Connect agent keys made before the cut-off stop working, also when just used; later ones and the machine token do not',async()=>{
  mock.timers.setTime(CUTOFF-1);
  const s=setup(),machine=(await s.mint()).json.token,secrets=['b','c'].map(c=>c.repeat(43));
  const hashes=await Promise.all(secrets.map(async x=>Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(x))).toString('hex')));
  mock.timers.setTime(CUTOFF+1000);
  s.stored.set('tokens',hashes.map((hash,i)=>({hash,createdAt:CUTOFF-1+i,usedAt:CUTOFF+500,lastSeen:CUTOFF+500})));
  assert.equal((await s.mcp(`vr_${SESSION}_${secrets[0]}`)).status,401,'made one millisecond before');
  assert.equal((await s.mcp(`vr_${SESSION}_${secrets[1]}`)).status,200,'made at the cut-off');
  assert.equal((await s.mcp(machine)).status,200);
});

test('exactly 7 days still works, a millisecond more does not',async()=>{
  for(const [wait,status] of [[WEEK,200],[WEEK+1,401]]){
    const s=setup(),token=await s.connect();await s.mcp(token,initialize('agent'));
    later(wait);assert.equal((await s.mcp(token)).status,status,`${wait} ms after the last use`);
  }
});

test('a use within seconds of the one before also counts',async()=>{
  const s=setup(),token=await s.connect();await s.mcp(token,initialize('agent'));
  later(20_000);await s.mcp(token);
  later(WEEK);assert.equal((await s.mcp(token)).status,200);
});

test('an expired machine token leaves a live Connect agent key and what the tab shared alone',async()=>{
  const s=setup(),token=await s.connect(),machine=(await s.mint()).json.token;
  await s.mcp(machine,initialize('fleet'));await s.mcp(token,initialize('agent'));await s.shareContext(SHARED);
  later(5*DAY);await s.mcp(token);
  later(2*DAY+1000);
  assert.equal((await s.mcp(machine)).status,401);
  assert.deepEqual(lastStatus(s).agents.map(a=>a.client),['agent'],'the open tab hears it');
  assert.equal((await s.mcp(token)).status,200);
  assert.ok(s.stored.get('context'));
});

test('a stored key without a creation time counts as made before the cut-off',async()=>{
  const s=setup(),token=await s.connect();
  delete s.stored.get('tokens')[0].createdAt;Object.assign(s.stored.get('tokens')[0],{usedAt:Date.now(),lastSeen:Date.now()});
  assert.equal((await s.mcp(token)).status,401);
  assert.deepEqual(s.stored.get('tokens'),[]);
});

test('no admin key or token appears in any log line, error or stored record',async()=>{
  const s=setup();
  const machine=(await s.mint()).json.token;
  await s.mint('wrong-key');
  await s.mcp(machine,initialize('fleet'));
  await s.mcp(`vr_${SESSION}_${'y'.repeat(43)}`);
  await s.disconnect();
  await s.mcp(machine);
  await s.mint();
  const stored=JSON.stringify([...s.stored.entries()]);
  for(const secret of secrets){
    const tail=secret.startsWith('vr_')?secret.slice(68):secret;
    for(const line of logged)assert.ok(!line.includes(tail),'a key or token was logged');
    assert.ok(!stored.includes(tail),'a key or token was stored in the clear');
  }
  // Only the one mint response carries a token; no answer carries the admin key.
  for(const body of bodies)assert.ok(!body.includes(ADMIN),'the admin key was echoed');
  assert.ok(!bodies.some(body=>body.includes(machine.slice(68))&&!body.includes('"status":"ok"')),'a token appeared outside its mint response');
});
