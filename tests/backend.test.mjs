// Probe failures must never expose an unrelated browser library. No real storage or network is used.
import test, {after} from 'node:test';
import assert from 'node:assert/strict';

const saved={indexedDB:globalThis.indexedDB,window:globalThis.window,fetch:globalThis.fetch,BroadcastChannel:globalThis.BroadcastChannel,setTimeout:globalThis.setTimeout,clearTimeout:globalThis.clearTimeout};
let browserState,reads=0,writes=0,opens=0;
globalThis.window={};
globalThis.BroadcastChannel=class {};
globalThis.indexedDB={open(){
  opens++;
  const request={result:{transaction(){
    const tx={objectStore:()=>({get(key){
      assert.equal(key,'state','tests never read session credentials');
      reads++;
      const request={result:structuredClone(browserState)};
      queueMicrotask(()=>{request.onsuccess();tx.oncomplete();});
      return request;
    },put(){writes++;throw Error('Unexpected browser write');}})};
    return tx;
  }}};
  queueMicrotask(()=>request.onsuccess());
  return request;
}};
const {openBackend}=await import('../web/backend.js');
after(()=>{for(const [key,value] of Object.entries(saved))value===undefined?delete globalThis[key]:globalThis[key]=value;});

test('loading the page code does not open the browser library',()=>assert.equal(opens,0,'the demo never opens the real one'));

const localVideo={id:'local-only',title:'Local review',label:'Local cut',durationMs:8000,fps:30};
const localComment={id:'local-note',videoId:localVideo.id,text:'Keep this note'};
const localTranscript={revision:'original',words:[{id:'W1',text:'Local words',startMs:0,endMs:500}]};
const response=(status,data)=>({ok:status>=200&&status<300,status,json:async()=>structuredClone(data)});
const failures={
  'network rejection':async()=>{throw TypeError('Failed to fetch');},
  'HTTP 503':async()=>response(503,{error:'Unavailable'}),
  'invalid JSON':async()=>({ok:true,status:200,json:async()=>{throw SyntaxError('Invalid JSON');}}),
  'invalid probe shape':async()=>response(200,{}),
};

for(const [name,probe] of Object.entries(failures)){
  test(`${name}: refuse fallback, then recover local data without writes`,async()=>{
    browserState={videos:[{id:'browser-only'}],comments:[],transcripts:{}};
    const original=structuredClone(browserState);reads=0;writes=0;
    globalThis.fetch=probe;
    await assert.rejects(openBackend({}),error=>error.code==='LOCAL_UNAVAILABLE'&&/review library/i.test(error.message));
    assert.equal(reads,0,'the failed probe never opens the browser library');
    globalThis.fetch=async route=>{
      if(route==='/api/local')return response(200,{local:true});
      if(route==='/api/videos')return response(200,[localVideo]);
      if(route==='/api/comments')return response(200,{comments:[localComment]});
      if(route==='/api/transcript/local-only')return response(200,localTranscript);
      throw Error(`Unexpected request: ${route}`);
    };
    const backend=await openBackend({});await backend.load();
    assert.equal(backend.mode,'local');
    assert.deepEqual(backend.videos(),[localVideo]);
    assert.deepEqual(backend.comments(),[localComment]);
    assert.deepEqual(await backend.transcript(localVideo),localTranscript);
    assert.deepEqual(browserState,original);
    assert.equal(writes,0);
  });
}

for(const [name,status,data] of [['hosted 404',404,null],['explicit browser mode',200,{local:false}]]){
  test(`${name} still opens the existing browser library`,async()=>{
    browserState={videos:[{id:'browser-only'}],comments:[],transcripts:{}};reads=0;writes=0;
    globalThis.fetch=async()=>response(status,data);
    const backend=await openBackend({});
    assert.equal(backend.mode,'browser');
    assert.deepEqual(backend.videos(),browserState.videos);
    assert.equal(reads,1);assert.equal(writes,0);
  });
}

test('agent status failure is unknown, then recovers without writing a request',async()=>{
  let status='503',writes=0;
  globalThis.fetch=async(route,options)=>{
    if(options?.method==='POST')writes++;
    if(route==='/api/local')return response(200,{local:true});
    if(status==='network')throw TypeError('Failed to fetch');
    if(status==='503')return response(503,{error:'Unavailable'});
    return response(200,{connected:status==='connected'});
  };
  const backend=await openBackend({});
  assert.equal(await backend.agentConnected(),null,'503 must not mean no agent');
  status='network';assert.equal(await backend.agentConnected(),null);
  status='absent';assert.equal(await backend.agentConnected(),false);
  status='connected';assert.equal(await backend.agentConnected(),true);
  assert.equal(writes,0,'rechecking status never resends a saved request');
});

test('an unresponsive agent status request is aborted and can recover',async()=>{
  let expire,aborted=false;const cleared=[];
  globalThis.setTimeout=(fn,delay)=>{assert.equal(delay,3000);expire=fn;return 1;};
  globalThis.clearTimeout=id=>cleared.push(id);
  globalThis.fetch=async(route,options)=>{
    if(route==='/api/local')return response(200,{local:true});
    return new Promise((resolve,reject)=>options?.signal?.addEventListener('abort',()=>{aborted=true;reject(Error('Aborted'));}));
  };
  try{
    const backend=await openBackend({}),check=backend.agentConnected();
    assert.equal(typeof expire,'function','status queries need a bounded deadline');
    expire();assert.equal(await check,null);assert.equal(aborted,true);
    globalThis.fetch=async()=>response(200,{connected:true});assert.equal(await backend.agentConnected(),true);
    assert.deepEqual(cleared,[1,1],'failed and successful status requests both clear their deadline');
  }finally{globalThis.fetch=saved.fetch;globalThis.setTimeout=saved.setTimeout;globalThis.clearTimeout=saved.clearTimeout;}
});

test('a stalled open-video poll is aborted after three seconds and can recover',async()=>{
  let expire,aborted=false;const cleared=[];
  globalThis.setTimeout=(fn,delay)=>{assert.equal(delay,3000);expire=fn;return 1;};
  globalThis.clearTimeout=id=>cleared.push(id);
  globalThis.fetch=async(route,options)=>{
    if(route==='/api/local')return response(200,{local:true});
    assert.equal(route,'/api/view-request');
    return new Promise((resolve,reject)=>options?.signal?.addEventListener('abort',()=>{aborted=true;reject(Error('Aborted'));}));
  };
  try{
    const backend=await openBackend({}),poll=backend.viewRequest();
    assert.equal(typeof expire,'function','open-video polls need a bounded deadline');
    expire();await assert.rejects(poll);assert.equal(aborted,true);
    globalThis.fetch=async()=>response(200,{id:'request'});assert.deepEqual(await backend.viewRequest(),{id:'request'});
    assert.deepEqual(cleared,[1,1],'failed and successful polls both clear their deadline');
  }finally{globalThis.fetch=saved.fetch;globalThis.setTimeout=saved.setTimeout;globalThis.clearTimeout=saved.clearTimeout;}
});

/** Fake timers and an app that refuses each view until recover(), then holds each one until finish(). */
function viewHarness(){
  const timers=new Map(),states=[],writes=[];let counter=0,fail=true,release;
  globalThis.setTimeout=(fn,delay)=>{assert.equal(delay,400);timers.set(++counter,fn);return counter;};
  globalThis.clearTimeout=id=>timers.delete(id);
  const flush=async()=>{for(const [id,fn] of timers){timers.delete(id);await fn();}await Promise.resolve();};
  globalThis.fetch=async(route,options)=>{
    if(route==='/api/local')return response(200,{local:true});
    assert.equal(route,'/api/view');writes.push(JSON.parse(options.body));
    if(fail)return response(503,{error:'Unavailable'});
    await new Promise(resolve=>{release=resolve;});return response(200,{ok:true});
  };
  return {timers,states,writes,flush,recover:()=>{fail=false;},finish:()=>release()};
}

test('retrying an unchanged view keeps a slow success current',async()=>{
  const {timers,states,writes,flush,recover,finish}=viewHarness();
  try{
    const backend=await openBackend({onViewStatus:ok=>states.push(ok)}),view={videoId:'same',playheadMs:2300};
    backend.setView({...view});await flush();assert.deepEqual(states,[false]);
    // The page retries every four seconds while the notice shows; this success takes longer than that.
    recover();backend.setView({...view});const slow=flush();await Promise.resolve();
    assert.equal(writes.length,2);
    backend.setView({...view});await flush();backend.setView({...view});await flush();
    assert.equal(writes.length,2,'a retry of the view already on its way is not sent again');
    finish();await new Promise(resolve=>saved.setTimeout(resolve,0));
    assert.deepEqual(states,[false,true],'the slow success clears the notice');
    await slow;assert.equal(writes.length,2);assert.equal(timers.size,0);
    // Once nothing is on its way, the same view can be sent again.
    backend.setView({...view});const again=flush();await Promise.resolve();
    assert.equal(writes.length,3);finish();await again;assert.deepEqual(states,[false,true,true]);
  }finally{globalThis.fetch=saved.fetch;globalThis.setTimeout=saved.setTimeout;globalThis.clearTimeout=saved.clearTimeout;}
});

test('view debounce reports failure and acknowledges only the newest view after recovery',async()=>{
  const {timers,states,writes,flush,recover,finish}=viewHarness();
  try{
    const backend=await openBackend({onViewStatus:ok=>states.push(ok)});
    backend.setView({videoId:'old',playheadMs:1000});backend.setView({videoId:'new',playheadMs:2300});
    assert.equal(writes.length,0);assert.equal(timers.size,1);
    await flush();assert.deepEqual(states,[false],'failed acknowledgement reaches the UI');
    assert.deepEqual(writes,[{videoId:'new',playheadMs:2300}]);
    recover();backend.setView({videoId:'new',playheadMs:2400});
    const first=flush();await Promise.resolve();
    backend.setView({videoId:'newest',playheadMs:3000});const second=flush();await Promise.resolve();
    assert.equal(writes.length,2,'updates are serialized so an old request cannot overwrite the latest');
    finish();await new Promise(resolve=>saved.setTimeout(resolve,0));
    assert.deepEqual(states,[false],'obsolete success must not clear the stale notice');
    finish();await first;await second;
    assert.deepEqual(writes.at(-1),{videoId:'newest',playheadMs:3000});assert.deepEqual(states,[false,true]);
  }finally{globalThis.fetch=saved.fetch;globalThis.setTimeout=saved.setTimeout;globalThis.clearTimeout=saved.clearTimeout;}
});

// What is between the page and the app in these tests: each POST gets `answer`, and the app's own state is in `app`.
const cutVideo={id:'cut-video',durationMs:8000,fps:30};
const cut={id:'C1',startMs:0,endMs:500,wordIds:['W1'],kind:'words',quote:'Local words',commentId:null};
const refused=async()=>({ok:false,status:403,json:async()=>{throw SyntaxError('Unexpected end of JSON input');}});
async function throughTunnel(run){
  const app={transcript:structuredClone(localTranscript),comments:[],reads:true,posts:[],answer:refused};
  globalThis.fetch=async(route,options)=>{
    if(route==='/api/local')return response(200,{local:true});
    if(options?.method==='POST'){const body=JSON.parse(options.body);app.posts.push([route,options.body]);return app.answer(body);}
    if(!app.reads)throw TypeError('Failed to fetch');
    return response(200,route==='/api/comments'?{comments:app.comments}:app.transcript);
  };
  try{await run(await openBackend({}),app);}finally{globalThis.fetch=saved.fetch;}
}
const saveCut=backend=>backend.saveTranscript(cutVideo,{...localTranscript,draftEdits:[cut]},{editsOnly:true});
const lose=change=>async body=>{change(body);throw TypeError('Failed to fetch');};

test('a cut save refused with an empty answer is looked up, and says it is not saved',()=>throughTunnel(async(backend,app)=>{
  const error=await saveCut(backend).catch(e=>e);
  assert.equal(error.message,'Not saved. Try again.');assert.equal(error.retry,true);assert.equal(error.unsure,undefined);
  assert.ok(app.posts[0][1].endsWith(',"editsOnly":true}'),'a private tunnel lets cut saves through by this end');
}));

test('a cut save that landed while its answer was lost counts as saved',()=>throughTunnel(async(backend,app)=>{
  app.answer=lose(body=>{app.transcript=body;});
  assert.deepEqual((await saveCut(backend)).draftEdits.map(e=>e.id),['C1']);
  assert.equal(app.posts.length,1,'nothing is sent twice');
}));

test('a cut save with no answer that cannot be looked up either stays unsure',()=>throughTunnel(async(backend,app)=>{
  app.reads=false;
  const error=await saveCut(backend).catch(e=>e);
  assert.equal(error.message,'No answer, so this may not be saved. Try again.');assert.equal(error.unsure,true);
}));

test('a cut save with no answer on words that changed elsewhere is a refusal',()=>throughTunnel(async(backend,app)=>{
  app.transcript={revision:'newer',words:[{id:'W1',text:'Other words',startMs:0,endMs:500}]};
  await assert.rejects(saveCut(backend),/transcript changed/);
  app.transcript=null;
  await assert.rejects(saveCut(backend),/transcript changed/);
  app.transcript={revision:'longer',words:[{id:'W1',text:'Past the end',startMs:cutVideo.durationMs+1000,endMs:cutVideo.durationMs+2000}]};
  await assert.rejects(saveCut(backend),/transcript changed/,'words of a render with another length');
}));

test('a comment change whose answer was lost is judged by what it changed',()=>throughTunnel(async(backend,app)=>{
  const note=app.comments[0]={id:'N1',videoId:'v',text:'A note',status:'open',labels:['Music']};
  const tried=async change=>backend.apply({action:'update',id:'N1',...change}).then(()=>'saved',error=>error.message);
  assert.equal(await tried({status:'done'}),'Not saved. Try again.');
  assert.equal(await tried({text:'Other'}),'Not saved. Try again.');
  assert.equal(await tried({labels:['Important'],labelsWere:[]}),'No answer, so this may not be saved. Try again.','labels are merged, so it cannot tell');
  app.answer=lose(body=>{Object.assign(note,body);});
  for(const change of [{status:'done'},{text:'Other'},{labels:['Important'],labelsWere:['Music']}])assert.equal(await tried(change),'saved',JSON.stringify(change));
}));

test('a refused edit brings the text that is there now',()=>throughTunnel(async(backend,app)=>{
  app.answer=async()=>response(409,{error:'Changed',now:'Theirs'});
  assert.equal((await backend.apply({action:'update',id:'N1',text:'Mine',textWas:'Old'}).catch(e=>e)).now,'Theirs');
}));

test('an error the app explains keeps its own words',()=>throughTunnel(async(backend,app)=>{
  app.answer=async()=>response(500,{error:'Disk full'});
  const error=await saveCut(backend).catch(e=>e);
  assert.equal(error.message,'Disk full');assert.equal(error.retry,undefined);
}));

test('a comment added or closed while its answer was lost is not sent again; one that did not land says so',()=>throughTunnel(async(backend,app)=>{
  const add={action:'add',videoId:'v',text:'A note',createdAt:'2026-12-18T10:00:00.000Z'},close={action:'reply',id:'N1',text:'Closed',status:'done'};
  await assert.rejects(backend.apply(add),/^Error: Not saved\. Try again\.$/);
  app.answer=lose(body=>{app.comments=[{...body,id:'N1',status:'open'}];});
  assert.deepEqual((await backend.apply(add)).map(c=>c.id),['N1']);
  app.answer=refused;await assert.rejects(backend.apply(close),/Not saved/);
  app.answer=lose(()=>{app.comments[0].status='done';});
  assert.equal((await backend.apply(close))[0].status,'done');
  const reply={action:'reply',id:'N1',text:'Yes',replyId:'r1'};
  app.answer=refused;await assert.rejects(backend.apply(reply),/Not saved/);
  app.answer=lose(()=>{app.comments[0].replies=[{id:'r1',text:'Yes'}];});
  assert.equal((await backend.apply(reply))[0].replies.length,1,'a reply is found by its id');
  app.answer=refused;
  assert.equal((await backend.apply({action:'delete',id:'N1'}).catch(e=>e)).unsure,true,'a command it cannot look up stays unsure');
}));

test('local comment saves take precedence over a pending refresh',()=>throughTunnel(async(backend,app)=>{
  for(const cmd of [{action:'add'},{action:'reply'},{action:'update',status:'done'},{action:'delete'},{action:'restore'}]){
    const saved=[{id:'one',text:cmd.action}];
    app.answer=()=>response(200,{comments:saved});
    app.comments=[];
    const waiting=Promise.withResolvers(),fetch=globalThis.fetch;
    globalThis.fetch=(route,options)=>route==='/api/videos'?waiting.promise:fetch(route,options);
    const before=backend.refresh();
    await backend.apply(cmd);
    waiting.resolve(response(200,[]));
    assert.deepEqual(await before,saved);
    assert.deepEqual(backend.comments(),saved);
    app.comments=[{id:'later'}];
    assert.deepEqual(await backend.refresh(),app.comments);
    globalThis.fetch=fetch;
  }
}));

test('remove and restore keep the latest video list',async t=>{
  let videos=[localVideo],hold;
  t.mock.method(globalThis,'fetch',async route=>{
    if(route==='/api/local')return response(200,{local:true});
    if(route==='/api/videos')return hold?.promise??response(200,videos);
    return response(200,{comments:[]});
  });
  const backend=await openBackend({});
  await backend.load();
  for(const action of ['removeVideo','restoreVideo']){
    const old=videos,waiting=hold=Promise.withResolvers();
    const before=backend.refresh();
    await backend[action](localVideo.id);
    videos=old.length?[]:[localVideo];hold=null;
    await backend.refresh();
    waiting.resolve(response(200,old));await before;
    assert.deepEqual(backend.videos(),videos);
  }
});
