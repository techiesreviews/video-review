// The versions of a video: a new render arrives, the list shows both, the older one opens, open comments are on the new
// one and done comments stay on theirs. Runs the offline app with its real server and agent tools, and the browser app
// with made-up files in its private file system and a stand-in relay. VERSIONS_SHOTS saves screenshots.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdir,mkdtemp,readFile,rename,rm,writeFile} from 'node:fs/promises';
import {createInterface} from 'node:readline';
import {join,resolve} from 'node:path';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=resolve('.');await mkdir('.scratch',{recursive:true});
const python=process.env.VIDEO_REVIEW_PYTHON||'python3',shots=process.env.VERSIONS_SHOTS;
const port=Number(process.env.VERSIONS_PORT||8899),base=`http://127.0.0.1:${port}`;

/** A silent recording of a given length. Another mark makes another file of the same length. */
function silence(seconds,mark=0){const rate=8000,frames=rate*seconds,wav=Buffer.alloc(44+frames*2);
  wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(rate,24);wav.writeUInt32LE(rate*2,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(frames*2,40);wav.writeInt16LE(mark,44);return wav;}
// Version 1 is 8 seconds. Version 2 leaves out its third and fourth second.
const first=silence(8),second=silence(6),render={durationMs:6000,keepRanges:[[0,60],[120,240]]};
const note=(id,text,startMs,status)=>({id,videoId:'demo',author:'you',text,startMs,endMs:null,status,category:'edit',createdAt:'2026-01-01T00:00:00Z',replies:[]});
const comments=[note('open-late','Bring the logo in here',5000,'open'),note('done-early','Lower the music',1000,'done')];
const entry={id:'demo',title:'Synthetic demo',label:'Rough cut',fps:30,durationMs:8000,keepRanges:[[0,240]]};
const transcript={revision:'synthetic',words:[{id:'W1',text:'Welcome',startMs:0,endMs:900},{id:'W2',text:'back',startMs:5000,endMs:5600}]};

const servers=[];
async function serve(data){
  const server=spawn(python,[join(root,'server.py'),'--port',String(port),'--data-dir',data],{cwd:root,stdio:'ignore'});servers.push(server);
  for(let i=0;i<80;i++){try{if((await fetch(base+'/api/local')).ok)return server;}catch{}await new Promise(r=>setTimeout(r,100));} // Connection refusal is expected while the temporary test server starts; later navigation verifies startup.
  throw Error('The local server did not start');
}
const stop=server=>new Promise(done=>{server.once('exit',done);server.kill();});

/** The agent's own tools, over the same connection an agent uses. */
function agentFor(data){
  const child=spawn(python,[join(root,'mcp_server.py'),'--data-dir',data],{stdio:['pipe','pipe','ignore']}),lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();servers.push(child);
  let id=0;const rpc=async(method,params)=>{child.stdin.write(JSON.stringify({jsonrpc:'2.0',id:++id,method,params})+'\n');return JSON.parse((await lines.next()).value).result;};
  return {start:()=>rpc('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'test',version:'1'}}),
    async tool(name,args){const r=await rpc('tools/call',{name,arguments:args});assert.ok(!r.isError,r.content[0].text);return JSON.parse(r.content[0].text);},stop:()=>stop(child)};
}

/** What both apps must show once version 2 is in. */
async function checkVersions(page,{width,name,reload}){
  const button=page.locator('#versionPicker .trigger'),menu=page.locator('#versionPicker .popup'),phone=width<700;
  const see=async key=>{if(phone)await page.locator(`.panel[data-on] [data-tab=${key}]`).click();};
  const shot=async label=>{if(shots)await page.screenshot({path:join(shots,`${name}-${width}-${label}.png`)});};
  const text=async()=>(await page.locator('.comment').allInnerTexts()).join('\n');
  const seconds=n=>page.waitForFunction(n=>Math.round(document.querySelector('#video').duration)===n,n);
  const show=async status=>{await see('comments');await page.locator(`[data-filter=${status}]`).click();};

  await page.waitForFunction(()=>document.querySelector('#versionSelect').selectedOptions[0]?.text==='Version 2');await seconds(6);
  await show('open');assert.match(await text(),/Bring the logo in here/);assert.match(await text(),/0:03/,'moved to its place in the new cut');
  await show('done');assert.doesNotMatch(await text(),/Lower the music/);await show('open');
  await button.click();
  assert.deepEqual((await menu.getByRole('option').allInnerTexts()).map(t=>t.replace(/\s+/g,' ').trim()),['Version 2 0:06','Version 1 0:08'],'newest first');
  assert.equal(await menu.locator('[aria-selected=true]').innerText().then(t=>t.includes('Version 2')),true);
  const box=await menu.boundingBox();assert.ok(box.x>=0&&box.x+box.width<=width,'the list stays on the screen');
  await shot('list');

  const combo=page.getByRole('combobox',{name:/^Versions/});
  assert.equal(await combo.getAttribute('aria-expanded'),'true');
  assert.equal(await combo.getAttribute('aria-activedescendant'),await menu.getByRole('option',{name:/Version 2/}).getAttribute('id'),'a screen reader hears the version in view');
  if(phone)await menu.getByRole('option',{name:/Version 1/}).tap();else await menu.getByRole('option',{name:/Version 1/}).click();
  await seconds(8);assert.equal(await combo.getAttribute('aria-expanded'),'false');
  assert.equal(await button.locator('[part=value]').textContent(),'Version 1');assert.equal(await menu.isVisible(),false);
  await show('open');assert.doesNotMatch(await text(),/Bring the logo in here/);await show('done');assert.match(await text(),/Lower the music/);
  await shot('older');
  await page.reload();await page.waitForFunction(()=>document.querySelector('#versionSelect').selectedOptions[0]?.text==='Version 1');await seconds(8);

  // The keyboard opens the list on the version in view, and Escape goes back to the button.
  await button.focus();await page.keyboard.press('Enter');assert.match(await menu.locator('[data-active=true]').innerText(),/Version 1/);
  await page.keyboard.press('Escape');assert.equal(await menu.isVisible(),false);assert.equal(await page.evaluate(()=>document.activeElement.id),'versionPicker');
  await page.keyboard.press('Enter');await page.keyboard.press('Home');assert.match(await menu.locator('[data-active=true]').innerText(),/Version 2/);
  await page.keyboard.press('Escape');await page.keyboard.press('Home');assert.match(await menu.locator('[data-active=true]').innerText(),/Version 2/,'Home opens the list on its first row');
  await page.keyboard.press('Escape');await page.keyboard.press('End');assert.match(await menu.locator('[data-active=true]').innerText(),/Version 1/,'End opens the list on its last row');await page.keyboard.press('Home');
  await page.keyboard.press('ArrowDown');assert.match(await menu.locator('[data-active=true]').innerText(),/Version 1/);await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');await seconds(6);assert.equal(await button.locator('[part=value]').textContent(),'Version 2');
  assert.equal(await page.evaluate(()=>document.activeElement.id),'versionPicker','the picker keeps the focus after a choice');
  await button.click();await menu.getByRole('option',{name:/Version 1/}).click();await seconds(8);
  await button.click();await menu.getByRole('option',{name:/Version 2/}).click();await seconds(6);assert.equal(await button.locator('[part=value]').textContent(),'Version 2');
  await page.locator('#libraryBtn').click();await page.locator('.library-open').first().waitFor();assert.equal(await page.locator('.library-open').count(),1,'the library lists the video once');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'nothing runs off the screen');
  await page.keyboard.press('Escape');
}

/** The browser app on a stored review, with made-up files in its private file system and a stand-in relay. locked() makes
 * the browser forget that it may read the file, as it does after a restart, until the reviewer says yes again. */
async function browserApp(size,{change={},words=transcript,empty=false,inputOnly=false}={}){
  const context=await browser.newContext(size),page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  const sent=[];page.on('request',r=>{if(r.method()!=='GET')sent.push(r.url());});
  await page.route('**/api/local',route=>route.fulfill({json:{local:false}}));
  await page.addInitScript(({entry,comments,transcript,empty,inputOnly})=>{
    window.WebSocket=class{readyState=1;sent=[];constructor(){window.relay=this;setTimeout(()=>this.onopen?.());}send(text){this.sent.push(JSON.parse(text));}close(){}};
    window.showOpenFilePicker=async()=>[await (await navigator.storage.getDirectory()).getFileHandle(window.pick||'edit.wav')];if(inputOnly)delete window.showOpenFilePicker;
    const seed=new Promise((done,fail)=>{const open=indexedDB.open('video-review',1);open.onupgradeneeded=()=>open.result.createObjectStore('kv');open.onerror=()=>fail(open.error);
      open.onsuccess=()=>{const db=open.result,tx=db.transaction('kv','readwrite'),store=tx.objectStore('kv'),had=store.get('state');had.onsuccess=()=>{if(!had.result&&!empty)store.put({videos:[{...entry,fileName:'edit.wav'}],comments,transcripts:{demo:transcript}},'state');};tx.oncomplete=()=>{db.close();done();};};});
    const real=window.fetch;window.fetch=async(...args)=>{await seed;return real(...args);};
    const asked=FileSystemFileHandle.prototype.queryPermission;FileSystemFileHandle.prototype.queryPermission=async function(...args){return localStorage.getItem('test-locked')?'prompt':asked.apply(this,args);};
    FileSystemFileHandle.prototype.requestPermission=async()=>'granted';
    window.putFile=async(name,bytes)=>{const file=await (await navigator.storage.getDirectory()).getFileHandle(name,{create:true}),out=await file.createWritable();await out.write(new Uint8Array(bytes));await out.close();};
  },{entry:{...entry,...change},comments,transcript:words,empty,inputOnly});
  await page.goto(base);await page.waitForFunction(()=>document.body.dataset.mode==='browser');
  return {context,page,sent,errors,
    put:(name,bytes)=>page.evaluate(([name,bytes])=>putFile(name,bytes),[name,[...bytes]]),
    async locked(){await page.evaluate(()=>localStorage.setItem('test-locked','1'));await page.reload();await page.waitForFunction(()=>document.body.dataset.mode==='browser');},
    async op(cmd){await page.waitForFunction(()=>window.relay);const id=`op-${++ops}`,answer=await page.evaluate(async({id,cmd})=>{await relay.onmessage({data:JSON.stringify({type:'op',op:{id,cmd}})});return relay.sent.find(m=>m.type==='op-result'&&m.id===id);},{id,cmd});assert.ok(answer.ok,answer.error);return answer.result;},
    state:()=>page.evaluate(()=>new Promise(done=>{const open=indexedDB.open('video-review',1);open.onsuccess=()=>{const get=open.result.transaction('kv').objectStore('kv').get('state');get.onsuccess=()=>{open.result.close();done(get.result);};};}))};
}
let ops=0;

let browser;const temps=[];
try{
  browser=await chromium.launch({headless:true});if(shots)await mkdir(shots,{recursive:true});
  if(!process.env.VERSIONS_P1_ONLY&&!process.env.VERSIONS_P2_ONLY){
    const data=await mkdtemp(resolve('.scratch/versions-association-'));temps.push(data);const server=await serve(data);
    for(const width of [1440,390])for(const withHandle of [false,true]){
      const app=await browserApp({viewport:{width,height:900},hasTouch:width===390},{inputOnly:!withHandle}),{page}=app;
      await app.put('edit.wav',first);
      await page.evaluate(({entry,transcript,comments})=>new Promise(done=>{const open=indexedDB.open('video-review',1);open.onsuccess=()=>{const tx=open.result.transaction('kv','readwrite');tx.objectStore('kv').put({videos:[{...entry,fileName:'edit.wav'},{...entry,id:'demo.v1',versionOf:'demo',version:1}],comments,transcripts:{demo:transcript,'demo.v1':transcript}},'state');tx.oncomplete=()=>{open.result.close();done();};};}),{entry,transcript,comments});
      await page.reload();await page.locator('#versionPicker .trigger').waitFor();
      const pick=async()=>{if(withHandle)await page.locator('#gateBtn').click();else{const chosen=page.waitForEvent('filechooser');await page.locator('#gateBtn').click();await (await chosen).setFiles({name:'edit.wav',mimeType:'audio/wav',buffer:first});}await page.waitForFunction(()=>document.querySelector('#gate').hidden&&!!document.querySelector('#video').getAttribute('src')&&document.querySelector('#video').readyState>=2&&Math.round(document.querySelector('#video').duration)===8);};
      const select=async older=>{await page.locator('#versionPicker .trigger').click();await page.locator('#versionPicker [role=option]').nth(older?1:0).click();};
      await select(true);await page.locator('#gate').waitFor();await pick();assert.equal((await app.state()).videos.find(v=>v.versionOf).fileUnsure,true);
      await select(false);await page.locator('#gate').waitFor();await pick();
      await select(true);await page.waitForTimeout(300);assert.equal(await page.locator('#gate').isVisible(),true,'a corrected association must ask for the older file, not play cached newer bytes'); // Give wrongly cached playback time to start before checking it is refused.
      await page.reload();await page.locator('#versionPicker .trigger').waitFor();if(await page.locator('#versionSelect').evaluate(select=>select.selectedOptions[0].text)!=='Version 1')await select(true);
      await page.waitForTimeout(300);assert.equal(await page.locator('#gate').isVisible(),true,'the older version must still ask after refresh');assert.deepEqual(app.errors,[]); // Give wrongly cached playback time to start after refresh before checking it is refused.
      await app.context.close();console.log(`PASS corrected provisional association forgets newer media before and after refresh at ${width}, handle=${withHandle}`);
    }
    await stop(server);
  }
  if(!process.env.VERSIONS_ASSOCIATION_ONLY&&!process.env.VERSIONS_P1_ONLY&&!process.env.VERSIONS_P2_ONLY)for(const width of [1440,390]){
    const size={viewport:{width,height:width===390?844:900},hasTouch:width===390};
    {// Offline app: the agent renames the reviewed file, renders under its name and calls open_video.
      const data=await mkdtemp(resolve('.scratch/versions-browser-'));temps.push(data);const media=join(data,'edit.wav');
      await writeFile(media,first);await mkdir(join(data,'transcripts'));
      await writeFile(join(data,'manifest.json'),JSON.stringify([{...entry,path:media,fileSize:first.length,fingerprint:createHash('sha256').update(first).digest('hex')}]));await writeFile(join(data,'comments.json'),JSON.stringify({comments}));
      await writeFile(join(data,'transcripts/demo.json'),JSON.stringify(transcript));
      const server=await serve(data),context=await browser.newContext(size),page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
      await page.goto(base);await page.waitForFunction(()=>Math.round(document.querySelector('#video').duration)===8);
      assert.equal(await page.locator('#versionPicker .trigger').isVisible(),false,'a stored video with one version looks as it did');
      const agent=agentFor(data);await agent.start();
      if(width>=700){await page.locator('#waveformToggle').click();await page.waitForFunction(()=>document.querySelector('#waveformCanvas').ariaBusy==='false');assert.equal(await page.locator('#waveformStatus').textContent(),'');}
      await rename(media,join(data,'edit-v1.wav'));await writeFile(media,second);
      const wave=page.locator('#waveformCanvas'),wide=width>=700,loudness=[];page.on('request',r=>{if(r.url().includes('/api/loudness/'))loudness.push(r.url());});
      if(wide){await page.locator('.transcript-word').nth(1).click();await page.locator('#transcriptNote').fill('half a thought');}
      await agent.tool('open_video',{videoId:'demo',...render});
      if(wide){// The waveform follows the new render without opening the video again, and what the reviewer was typing stays.
        await page.waitForFunction(()=>document.querySelector('#waveformCanvas').getAttribute('aria-valuemax')==='6');
        await page.waitForFunction(()=>Math.round(document.querySelector('#video').duration)===6&&document.querySelector('#waveformCanvas').ariaBusy==='false');
        await agent.tool('set_transcript',{videoId:'demo',transcript:{revision:'new',words:[{id:'new1',text:'Updated',startMs:0,endMs:900}]}});
        await page.locator('.transcript-word',{hasText:'Updated'}).click();
        assert.equal(await page.locator('#transcriptNote').inputValue(),'half a thought','a note whose old timing changed waits for the next selection');
        for(let i=0;i<50&&!loudness.length;i++)await page.waitForTimeout(100); // Give queued version and transcript notifications a chance to run before checking the resulting or unchanged state.
        assert.equal(loudness.length,1,'the loudness is asked for the new file');
        await page.locator('#transcriptNote').fill('');await page.keyboard.press('Escape');
        await page.waitForFunction(()=>document.querySelector('#waveformCanvas').ariaBusy==='false');
        await page.waitForFunction(()=>Math.round(document.querySelector('#video').duration)===6&&document.querySelector('#waveformCanvas').ariaBusy==='false');
        assert.equal(await page.locator('#waveformStatus').textContent(),'');assert.equal(await page.locator('#buildWaveform').isVisible(),false);
        assert.equal(await wave.getAttribute('aria-valuemax'),'6');assert.equal(await wave.getAttribute('data-end-ms'),'6000');
      }
      await checkVersions(page,{width,name:'offline'});
      if(wide){
        await agent.tool('set_transcript',{videoId:'demo',transcript:{fps:30,keepRanges:[[60,240]],words:[{id:'map-new',text:'CorrectedMapping',startMs:0,endMs:700}]}});
        await page.locator('.transcript-word',{hasText:'CorrectedMapping'}).click();await page.locator('#transcriptNote').fill('range correction note');await page.locator('#transcriptNote').press('Enter');
        await page.waitForFunction(()=>document.querySelector('#transcriptNote').value==='');
        const saved=JSON.parse(await readFile(join(data,'comments.json'),'utf8')).comments.find(c=>c.text==='range correction note');assert.equal(saved.sourceSpans[0].sourceStartFrame,60,'a mapping-only correction refreshes the note guard');
      }

      assert.ok((await readFile(join(data,'edit-v1.wav'))).equals(first),'the old file is untouched');
      assert.deepEqual(errors,[]);console.log(`PASS ${width} offline app: list, older version, comments and way back`);
      await agent.stop();await context.close();await stop(server);
    }
    {// Browser app: the same steps on files this browser has a handle to, with the relay bringing the agent's call.
      const data=await mkdtemp(resolve('.scratch/versions-browser-'));temps.push(data);
      const server=await serve(data),{context,page,sent,errors}=await browserApp(size);
      await page.evaluate(bytes=>putFile('edit.wav',bytes),[...first]);await page.evaluate(bytes=>putFile('edit-v1.wav',bytes),[...first]);
      await page.locator('#gateBtn').click();await page.waitForFunction(()=>Math.round(document.querySelector('#video').duration)===8);
      assert.equal(await page.locator('#versionPicker .trigger').isVisible(),false,'a stored video with one version looks as it did');
      await page.evaluate(bytes=>putFile('edit.wav',bytes),[...second]);
      const answer=await page.evaluate(async render=>{await relay.onmessage({data:JSON.stringify({type:'op',op:{id:'op-1',cmd:{action:'open-video',videoId:'demo',render}}})});return relay.sent.find(m=>m.type==='op-result');},render);
      assert.ok(answer.ok,answer.error);
      await page.waitForFunction(()=>document.querySelector('#versionSelect').selectedOptions[0]?.text==='Version 2');
      // The older version asks once for the file the agent renamed, and refuses the new one in its place.
      await page.locator('#versionPicker .trigger').click();await page.locator('#versionPicker [role=option]').nth(1).click();
      await page.waitForFunction(()=>document.querySelector('#gateTitle').innerText==='Open version 1'||Math.round(document.querySelector('#video').duration)===8);
      const asked=await page.locator('#gate').isVisible();
      if(asked){
        if(shots)await page.screenshot({path:join(shots,`browser-${width}-gate.png`)});
        await page.locator('#gateBtn').click();await page.locator('#toast.error.show').waitFor();assert.match(await page.locator('#toastText').innerText(),/version 2/);
        await page.evaluate(()=>{window.pick='edit-v1.wav';});await page.locator('#gateBtn').click();await page.waitForFunction(()=>Math.round(document.querySelector('#video').duration)===8);
      }
      await page.locator('#versionPicker .trigger').click();await page.locator('#versionPicker [role=option]').first().click();
      await checkVersions(page,{width,name:'browser'});
      assert.deepEqual(sent,[],'nothing is uploaded');assert.deepEqual(errors,[]);console.log(`PASS ${width} browser app: list, older version${asked?' (asked for its file once)':''}, comments and way back`);
      await context.close();await stop(server);
    }
  }
  if(!process.env.VERSIONS_ASSOCIATION_ONLY){// What a reviewer and an agent can do out of order, in the browser app.
    const data=await mkdtemp(resolve('.scratch/versions-browser-'));temps.push(data);const server=await serve(data),size={viewport:{width:1440,height:900}};
    const other=silence(8,1),third=silence(6,2),unrelated=silence(8,3);
    const length=(page,n)=>page.waitForFunction(n=>Math.round(document.querySelector('#video').duration)===n,n);
    const version=(page,n)=>page.waitForFunction(n=>document.querySelector('#versionSelect').selectedOptions[0]?.text==='Version '+n,n);
    const begin=async options=>{const app=await browserApp(size,options);await app.put('edit.wav',first);await app.page.locator('#gateBtn').click();await length(app.page,8);return app;};
    const on=(state,id)=>state.comments.filter(c=>c.videoId===id).map(c=>c.id).sort();

    if(!process.env.VERSIONS_P2_CASE||process.env.VERSIONS_P2_CASE==='legacy'){
      const sha256=createHash('sha256').update(first).digest('hex'),sample='sample-sha256:'+createHash('sha256').update(`${other.length}:`).update(other).digest('hex');
      const savedWords={...transcript,draftEdits:[{id:'legacy-cut',startMs:0,endMs:900,wordIds:['W1'],quote:'Welcome',kind:'words'}]},app=await browserApp(size,{change:{sha256,fingerprint:sample},words:savedWords}),{page}=app;let confirmations=0;page.on('dialog',dialog=>{confirmations++;dialog.accept();});
      await app.put('edit.wav',other);await page.locator('#gateBtn').click();await length(page,8);const state=await app.state();
      assert.equal(state.videos.length,1,'confirmed legacy identity correction is not a new version');assert.equal(state.videos[0].sha256,sha256);assert.equal(state.videos[0].fingerprint,createHash('sha256').update(other).digest('hex'));
      assert.deepEqual(state.videos[0].identityCorrections.map(c=>[c.fingerprint,c.sha256]),[[sample,sha256]]);assert.deepEqual(state.transcripts.demo.draftEdits.map(c=>c.id),['legacy-cut']);assert.deepEqual(state.comments.map(c=>[c.id,c.videoId]),comments.map(c=>[c.id,c.videoId]));assert.ok(confirmations>0,'the contradictory identity needs explicit confirmation');
      await app.context.close();console.log('PASS confirmed legacy file association preserves Version1, original registration, cuts and comments');
    }
    if(!process.env.VERSIONS_P2_CASE||process.env.VERSIONS_P2_CASE==='cache'){
      const app=await begin(),{page}=app,countReads=()=>{window.hashSlices=0;window.currentReads=0;const slice=Blob.prototype.slice,get=FileSystemFileHandle.prototype.getFile;Blob.prototype.slice=function(...args){if(this instanceof File)window.hashSlices++;return slice.apply(this,args);};FileSystemFileHandle.prototype.getFile=function(...args){window.currentReads++;return get.apply(this,args);};};await page.evaluate(countReads);await page.addInitScript(countReads);
      for(let i=0;i<3;i++)await app.op({action:'set-transcript',videoId:'demo',transcript:{...transcript,revision:'unchanged-file-'+i}});
      assert.ok(await page.evaluate(()=>window.currentReads)>=3,'every update rereads the current handle');assert.equal(await page.evaluate(()=>window.hashSlices),0,'an unchanged verified handle does not rehash file bytes');
      await page.reload();await length(page,8);assert.ok(await page.evaluate(()=>window.currentReads)>0);assert.equal(await page.evaluate(()=>window.hashSlices),0,'reload reuses a persisted proof only after reading current handle metadata');
      await app.put('edit.wav',other);await app.op({action:'open-video',videoId:'demo',render:{durationMs:8000,keepRanges:entry.keepRanges}});assert.equal((await app.state()).videos.length,2);assert.ok(await page.evaluate(()=>window.hashSlices)>0,'changed metadata gets a new full hash');
      await app.context.close();console.log('PASS current-handle metadata is read each time; unchanged full hashes are reused and changed files rehash');
    }
    if(!process.env.VERSIONS_P2_CASE||process.env.VERSIONS_P2_CASE==='legacy-flow'){
      const sha256=createHash('sha256').update(first).digest('hex'),sample='sample-sha256:'+createHash('sha256').update(`${other.length}:`).update(other).digest('hex'),app=await browserApp(size,{change:{sha256,fingerprint:sample},words:{...transcript,draftEdits:[{id:'legacy-cut',startMs:0,endMs:900,wordIds:['W1'],quote:'Welcome',kind:'words'}]}}),{page}=app;page.on('dialog',dialog=>dialog.accept());
      await app.put('edit.wav',other);await page.evaluate(async()=>{const handle=await(await navigator.storage.getDirectory()).getFileHandle('edit.wav'),file=await handle.getFile();await new Promise(done=>{const open=indexedDB.open('video-review',1);open.onsuccess=()=>{const tx=open.result.transaction('kv','readwrite'),store=tx.objectStore('kv');store.put(handle,'handle:demo');store.put({file,key:'duration:8000'},'media:demo');tx.oncomplete=()=>{open.result.close();done();};};});});
      await app.op({action:'set-transcript',videoId:'demo',transcript:{fps:30,words:[{id:'next',text:'WaitingWords',startMs:0,endMs:700}]}});assert.equal((await app.state()).videos.length,1,'an agent update cannot silently split an ambiguous legacy review');
      await app.locked();await app.op({action:'open-video',videoId:'demo',render:{durationMs:8000,keepRanges:entry.keepRanges}});await page.locator('#gateBtn').click();await length(page,8);
      const state=await app.state();assert.equal(state.videos.length,1,'confirmation of the reviewed file leaves the new render waiting');assert.deepEqual(state.transcripts.demo.draftEdits.map(c=>c.id),['legacy-cut']);assert.equal(state.videos[0].incoming.transcript.words[0].text,'WaitingWords');assert.ok(state.videos[0].identityCorrections.length);
      await app.context.close();console.log('PASS ambiguous legacy agent updates do not split versions; confirmed current file leaves waiting render separate');
    }
    if(!process.env.VERSIONS_P2_CASE||process.env.VERSIONS_P2_CASE==='order'){
      // The agent does not wait for its new render before it sends the words of it.
      const app=await begin(),{page}=app;await app.put('edit.wav',second);
      const together=cmds=>page.evaluate(async cmds=>{await Promise.all(cmds.map(([id,cmd])=>relay.onmessage({data:JSON.stringify({type:'op',op:{id,cmd}})})));return cmds.map(([id])=>relay.sent.filter(m=>m.type==='op-result'&&m.id===id));},cmds);
      const newWords={words:[{id:'next',text:'NewWords',startMs:0,endMs:700}]},open={action:'open-video',videoId:'demo',render};
      let answers=await together([['order-1',open],['order-2',{action:'set-transcript',videoId:'demo',transcript:newWords}]]);
      assert.deepEqual(answers.map(([a])=>[a.ok,a.error]),[[true,undefined],[true,undefined]],'the words wait for the render that came before them');
      await page.locator('.transcript-word',{hasText:'NewWords'}).waitFor();let state=await app.state();
      assert.equal(state.transcripts.demo.words[0].text,'NewWords');assert.equal(state.transcripts[state.videos.find(v=>v.versionOf).id].words[0].text,'Welcome','the older version keeps its own words');

      // Words that waited behind a render that did not open are not put on the version before it.
      answers=await together([['order-3',{...open,render:{keepRanges:[[60,0]]}}],['order-4',{action:'set-transcript',videoId:'demo',transcript:{words:[{id:'lost',text:'Misplaced',startMs:0,endMs:700}]}}]]);
      assert.equal(answers[0][0].ok,false);assert.equal(answers[1][0].ok,false);assert.match(answers[1][0].error,/render before it did not open/);
      assert.equal((await app.state()).transcripts.demo.words[0].text,'NewWords');
      answers=await together([['order-5',{action:'set-transcript',videoId:'demo',transcript:{words:[{id:'later',text:'Later',startMs:0,endMs:700}]}}]]);assert.equal(answers[0][0].ok,true,'later words are not held to that failure');
      // The words of the older version do not depend on that render.
      answers=await together([['order-11',{...open,render:{keepRanges:[[60,0]]}}],['order-12',{action:'set-transcript',videoId:state.videos.find(v=>v.versionOf).id,transcript}]]);
      assert.deepEqual(answers.map(([a])=>a.ok),[false,true]);
      // A reply in between is applied, and does not hide the failure from the words after it.
      answers=await together([['order-8',{...open,render:{keepRanges:[[60,0]]}}],['order-9',{action:'reply',id:'open-late',author:'ai',text:'On it'}],['order-10',{action:'set-transcript',videoId:'demo',transcript:newWords}]]);
      assert.deepEqual(answers.map(([a])=>a.ok),[false,true,false]);assert.match(answers[2][0].error,/render before it did not open/);

      // A file that is never read to its end holds nothing up for ever, and writes nothing when it is read after all.
      await page.evaluate(()=>{const real=window.setTimeout,get=FileSystemFileHandle.prototype.getFile;window.setTimeout=(run,ms,...rest)=>real(run,ms===60_000?500:ms,...rest);
        const held=[];FileSystemFileHandle.prototype.getFile=function(){return new Promise(done=>held.push(()=>done(get.call(this))));};window.letGo=()=>{window.setTimeout=real;FileSystemFileHandle.prototype.getFile=get;for(const go of held)go();};});
      answers=await Promise.race([together([['order-13',{action:'set-transcript',videoId:'demo',transcript:{words:[{id:'stuck',text:'Stuck',startMs:0,endMs:700}]}}],['order-14',{action:'reply',id:'open-late',author:'ai',text:'Next one'}]]),page.waitForTimeout(8000)]); // A fixed limit: without it, a line that is stuck would hang this test.
      assert.ok(answers,'the change after it goes on');assert.deepEqual(answers.map(([a])=>a.ok),[false,true]);assert.match(answers[0][0].error,/could not be read/);
      const now=await app.state();await page.evaluate(()=>window.letGo());await page.waitForTimeout(500); // Give a wrongly accepted late read time to write.
      assert.deepEqual((await app.state()).transcripts,now.transcripts);assert.equal(now.transcripts.demo.words[0].text,'Later');
      // The same change delivered twice while it runs is applied once, and both deliveries get its own answer.
      answers=await together([['order-6',{action:'get-transcript',videoId:'demo'}],['order-6',{action:'get-transcript',videoId:'demo'}]]);
      for(const answer of answers[0])assert.equal(answer.result.transcript?.words[0].text,'Later');

      // An answer that is ready while the connection is down goes out once the server knows this tab again.
      const late=await page.evaluate(async()=>{const before=relay,running=before.onmessage({data:JSON.stringify({type:'op',op:{id:'order-7',cmd:{action:'reply',id:'open-late',author:'ai',text:'Working on it'}}})});
        before.readyState=3;before.onclose();await running;const down=before.sent.some(m=>m.id==='order-7');
        for(let i=0;i<50&&relay===before;i++)await new Promise(done=>setTimeout(done,100));
        const early=relay.sent.some(m=>m.id==='order-7');relay.onmessage({data:JSON.stringify({type:'status',connected:true,agents:[],waiting:false})});
        return {down,early,sent:relay.sent.filter(m=>m.id==='order-7').map(m=>m.ok)};});
      assert.deepEqual(late,{down:false,early:false,sent:[true]});
      assert.deepEqual(app.errors,[]);await app.context.close();console.log('PASS changes on one video run in order, and every one gets its own answer');
    }
    if(!process.env.VERSIONS_P2_CASE||process.env.VERSIONS_P2_CASE==='late-answer')for(const end of ['granted','denied','dropped']){
      // The browser asks whether it may read a file, or still opens a dropped one, while the person goes on to another video of the same length.
      const app=await browserApp(size),{page}=app;await app.put('edit.wav',first);await app.put('other.wav',other);
      await page.evaluate(entry=>new Promise(done=>{const open=indexedDB.open('video-review',1);open.onsuccess=()=>{const store=open.result.transaction('kv','readwrite').objectStore('kv'),read=store.get('state');read.onsuccess=()=>{read.result.videos.push({...entry,id:'other',title:'Other video',fileName:'other.wav'});store.put(read.result,'state').onsuccess=()=>{open.result.close();done();};};};}),entry);
      await page.reload();await page.waitForFunction(()=>document.querySelector('#videoSelect').options.length===2);
      const select=async id=>{await page.locator('#videoSelect').evaluate((n,id)=>{n.value=id;n.onchange({target:n});},id);await page.waitForFunction(title=>document.querySelector('#videoTitle').textContent===title,id==='demo'?'Synthetic demo':'Other video');};
      const src=()=>page.locator('#video').getAttribute('src'),plays=()=>page.waitForFunction(()=>{const v=document.querySelector('#video');return !!v.getAttribute('src')&&Math.round(v.duration)===8;});
      await select('other');await page.evaluate(()=>{window.pick='other.wav';});await page.locator('#gateBtn').click();await plays();
      if(end!=='dropped'){
        await select('demo');await page.evaluate(()=>{window.pick='edit.wav';});await page.locator('#gateBtn').click();await plays();
        // Too large for a private copy, so its file has to be read from the computer again.
        await page.evaluate(()=>new Promise(done=>{const open=indexedDB.open('video-review',1);open.onsuccess=()=>{const tx=open.result.transaction('kv','readwrite');tx.objectStore('kv').delete('media:demo');tx.oncomplete=()=>{open.result.close();done();};};}));
        await app.locked();
      }
      await select('demo');await page.locator('#gate').waitFor();
      await page.evaluate(()=>{window.answer=null;FileSystemFileHandle.prototype.requestPermission=()=>new Promise(done=>{window.answer=done;});});
      if(end==='dropped')await page.evaluate(async()=>{
        const handle=await (await navigator.storage.getDirectory()).getFileHandle('edit.wav'),file=await handle.getFile(),drop=new Event('drop',{cancelable:true});
        drop.dataTransfer={items:[{kind:'file',getAsFileSystemHandle:()=>new Promise(done=>{window.answer=()=>done(handle);}),getAsFile:()=>file}]};document.dispatchEvent(drop);});
      else await page.locator('#gateBtn').click();
      await page.waitForFunction(()=>!!window.answer);
      await select('other');await plays();const playing=await src();await page.waitForFunction(()=>!document.querySelector('#toast.show'));
      await page.evaluate(end=>window.answer(end),end);
      await page.waitForTimeout(700); // Give a wrongly accepted answer time to reach the screen.
      assert.equal(await src(),playing,`the other video plays on (${end})`);assert.equal(await page.locator('#gate').isVisible(),false);assert.equal(await page.locator('#toast.show').count(),0);
      assert.equal(await page.locator('dialog[open]').count(),0);
      await select('demo');
      if(end==='denied'){await page.locator('#gate').waitFor();assert.match(await page.locator('#gateTitle').innerText(),/Open the video again/);}
      else{await plays();assert.notEqual(await src(),playing);} // The answer still counts for the video it was for.
      assert.deepEqual(app.errors,[]);await app.context.close();console.log(`PASS a late answer about a file (${end}) leaves the video on screen alone`);
    }
    if(!process.env.VERSIONS_P2_CASE||process.env.VERSIONS_P2_CASE==='permission'){
      const app=await begin(),{page}=app;await app.locked();await app.op({action:'open-video',videoId:'demo',render:{durationMs:8000,keepRanges:entry.keepRanges}});
      await page.locator('#gateBtn').click();await length(page,8);let state=await app.state();assert.equal(state.videos[0].announced,undefined,'granting permission does not choose another file');assert.equal(state.videos[0].fileUnsure,undefined);
      for(const text of ['PermissionOne','PermissionTwo'])await app.op({action:'set-transcript',videoId:'demo',transcript:{fps:30,words:[{id:'one',text,startMs:0,endMs:700}]}});
      await page.locator('.transcript-word',{hasText:'PermissionTwo'}).waitFor();state=await app.state();assert.equal(state.videos.length,1);
      await app.context.close();console.log('PASS restoring permission for unchanged bytes ends the announcement and keeps corrected words visible');
    }
    if(!process.env.VERSIONS_P2_CASE||process.env.VERSIONS_P2_CASE==='legacy-older'){
      const sha256=createHash('sha256').update(first).digest('hex'),sample='sample-sha256:'+createHash('sha256').update(`${other.length}:`).update(other).digest('hex'),app=await browserApp(size,{change:{sha256,fingerprint:sample},words:{...transcript,draftEdits:[{id:'legacy-cut',startMs:0,endMs:900,wordIds:['W1'],quote:'Welcome',kind:'words'}]}}),{page}=app;page.on('dialog',dialog=>dialog.accept());
      await app.put('edit-v1.wav',other);await app.put('edit.wav',third);await page.evaluate(async()=>{const handle=await(await navigator.storage.getDirectory()).getFileHandle('edit.wav');await new Promise(done=>{const open=indexedDB.open('video-review',1);open.onsuccess=()=>{const tx=open.result.transaction('kv','readwrite');tx.objectStore('kv').put(handle,'handle:demo');tx.oncomplete=()=>{open.result.close();done();};};});});
      await app.op({action:'open-video',videoId:'demo',render});await length(page,6);await page.locator('#versionPicker .trigger').click();await page.locator('#versionPicker [role=option]').nth(1).click();await page.evaluate(()=>{window.pick='edit-v1.wav';});await page.locator('#gateBtn').click();
      await page.waitForFunction(()=>Math.round(document.querySelector('#video').duration)===8||document.querySelector('#toast').classList.contains('error'));assert.equal(await page.locator('#video').evaluate(v=>Math.round(v.duration)),8,'an older legacy version can confirm and open its own file');
      const state=await app.state(),older=state.videos.find(v=>v.versionOf);assert.equal(state.videos.length,2);assert.equal(older.sha256,sha256);assert.ok(older.identityCorrections.length);assert.deepEqual(state.transcripts[older.id].draftEdits.map(c=>c.id),['legacy-cut']);
      await app.context.close();console.log('PASS an older legacy version opens its confirmed file without a false additional version or lost cuts');
    }
    if(!process.env.VERSIONS_P2_ONLY){
    {// A cached File is a snapshot, not permission to read the current disk file.
      const app=await begin(),{page}=app;
      await page.evaluate(()=>new Promise(done=>{delete window.showOpenFilePicker;const open=indexedDB.open('video-review',1);open.onsuccess=()=>{const tx=open.result.transaction('kv','readwrite');tx.objectStore('kv').delete('handle:demo');tx.oncomplete=()=>{open.result.close();done();};};}));
      await app.op({action:'open-video',videoId:'demo',render:{durationMs:8000,keepRanges:entry.keepRanges}});
      assert.equal(await page.locator('#gate').isVisible(),true,'unknown disk identity asks for the render file');
      assert.equal((await app.state()).videos.length,1);await app.context.close();
      console.log('PASS a cached File without a readable handle asks for the updated render');
    }
    {// Matching sampled ends do not identify a file whose middle changed.
      const padded=Buffer.concat([first,Buffer.alloc(4*1024*1024-first.length)]),changed=Buffer.from(padded);changed[2*1024*1024]=1;
      const sha256=createHash('sha256').update(padded).digest('hex'),app=await browserApp(size,{change:{sha256}}),{page}=app;
      await app.put('edit.wav',padded);await page.locator('#gateBtn').click();await length(page,8);
      await app.put('edit.wav',changed);await app.op({action:'open-video',videoId:'demo',render:{durationMs:8000,keepRanges:entry.keepRanges}});
      assert.equal((await app.state()).videos.length,2,'a middle-only replacement is another version');
      const state=await app.state();assert.equal(state.videos.find(v=>v.versionOf).fingerprint,sha256);assert.notEqual(state.videos[0].fingerprint,sha256);
      await app.context.close();console.log('PASS a registered full hash and whole-file fingerprints detect matching-end replacements');
    }
    {// A note on old words is not sent using a new render's source mapping.
      const app=await begin(),{page}=app;await page.locator('.transcript-word').nth(1).click();await page.locator('#transcriptNote').fill('keep this thought');
      await app.put('edit.wav',second);await app.op({action:'open-video',videoId:'demo',render});await length(page,6);
      assert.equal(await page.locator('.transcript-word.selected').count(),0,'the old selection was invalidated');await page.keyboard.press('Enter');
      assert.equal((await app.state()).comments.filter(c=>c.text==='keep this thought').length,0);
      await app.op({action:'set-transcript',videoId:'demo',transcript:{fps:30,keepRanges:render.keepRanges,words:[{id:'fresh',text:'Fresh',startMs:1000,endMs:1500}]}});
      await page.locator('.transcript-word',{hasText:'Fresh'}).click();assert.equal(await page.locator('#transcriptNote').inputValue(),'keep this thought');await page.locator('#transcriptNote').press('Enter');
      await page.waitForFunction(()=>document.querySelector('#transcriptNote').value==='');const note=(await app.state()).comments.find(c=>c.text==='keep this thought');assert.equal(note.videoId,'demo');assert.equal(note.sourceSpans[0].sourceStartFrame,30);
      await app.context.close();console.log('PASS a replacement clears stale selection and a newly selected note uses the correct source frame');
    }
    {// Seeing a replacement on disk before the agent announcement cannot overwrite the reviewed identity.
      const app=await begin(),{page}=app,known=(await app.state()).videos[0].fingerprint;
      await app.put('edit.wav',other);await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
      await page.waitForTimeout(1000); // Let the visibility refresh inspect the changed disk file before the agent announces it.
      assert.equal((await app.state()).videos[0].fingerprint,known);
      await app.op({action:'open-video',videoId:'demo',render:{durationMs:8000,keepRanges:entry.keepRanges}});
      assert.equal((await app.state()).videos.length,2);assert.equal((await app.state()).videos.find(v=>v.versionOf).fingerprint,known);
      await app.context.close();console.log('PASS a disk replacement seen before announcement preserves the reviewed identity');
    }
    {// Old disk bytes are not the identity of a waiting render with different words.
      const app=await begin(),{page}=app,known=(await app.state()).videos[0].fingerprint;await app.locked();
      await app.op({action:'open-video',videoId:'demo',render:{durationMs:8000,keepRanges:entry.keepRanges}});
      const payload=text=>({fps:30,keepRanges:entry.keepRanges,words:[{id:'one',text,startMs:0,endMs:700}]});
      await app.op({action:'set-transcript',videoId:'demo',transcript:payload('Second')});await page.evaluate(()=>localStorage.removeItem('test-locked'));
      await app.op({action:'set-transcript',videoId:'demo',transcript:payload('Third')});
      const state=await app.state();assert.equal(state.videos[0].fingerprint,undefined);assert.equal(state.videos.find(v=>v.versionOf).fingerprint,known);
      assert.equal(state.transcripts.demo.words[0].text,'Second');assert.equal(state.videos[0].incoming.transcript.words[0].text,'Third');
      assert.equal(await page.evaluate(()=>new Promise(done=>{const open=indexedDB.open('video-review',1);open.onsuccess=()=>{const r=open.result.transaction('kv').objectStore('kv').get('media:demo.v1');r.onsuccess=()=>{done(!!r.result);open.result.close();};};})),true,'the old private copy follows its version by full hash');
      await app.context.close();console.log('PASS waiting render identity stays unknown and the old stored copy follows its full hash');
    }
    {// A registered video may receive another same-length render before its first open.
      const sha256=createHash('sha256').update(first).digest('hex'),app=await browserApp(size,{change:{sha256,addedBy:'ai'},words:null}),{page}=app;
      await app.put('edit.wav',other);await app.op({action:'open-video',videoId:'demo',render:{durationMs:8000,keepRanges:entry.keepRanges}});
      await page.locator('#gateBtn').click();await length(page,8);assert.equal((await app.state()).videos.length,1);
      assert.equal((await app.state()).videos[0].sha256,sha256);await app.context.close();
      console.log('PASS an announced same-length render opens before the registered first file was ever opened');
    }
    {// Explicitly choosing a changed file can make a new version without an agent.
      const app=await begin(),{page}=app;page.on('dialog',dialog=>dialog.accept());await app.put('manual.wav',other);await page.evaluate(()=>{window.pick='manual.wav';});
      await page.locator('#moreBtn').click();await page.locator('#otherFile').click();await version(page,2);await length(page,8);
      assert.equal((await app.state()).videos.length,2);await app.context.close();console.log('PASS a reviewer can choose a same-length replacement as the next version without an agent');
    }
    for(const correctedRanges of [false,true]){
      const sha256=createHash('sha256').update(first).digest('hex'),app=await browserApp(size,{change:{sha256,addedBy:'ai',...(correctedRanges?{keepRanges:undefined}:{})},words:null}),{page}=app;
      await app.put('edit.wav',first);await app.op({action:'open-video',videoId:'demo',render:{durationMs:8000,keepRanges:entry.keepRanges}});
      await app.op({action:'set-transcript',videoId:'demo',transcript:{fps:30,keepRanges:entry.keepRanges,words:[{id:'registered',text:'RegisteredWords',startMs:0,endMs:700}]}});
      await page.locator('#gateBtn').click();await length(page,8);await page.locator('.transcript-word',{hasText:'RegisteredWords'}).waitFor();assert.equal((await app.state()).videos.length,1);
      await app.context.close();console.log('PASS unopened registered file stays one version with visible words',correctedRanges?'corrected ranges':'same metadata');
    }
    {// A registration without a render announcement still rejects unrelated bytes.
      const sha256=createHash('sha256').update(first).digest('hex'),app=await browserApp(size,{change:{sha256,addedBy:'ai'},words:null}),{page}=app;
      await app.put('edit.wav',other);await page.locator('#gateBtn').click();await page.locator('#toast.error.show').waitFor();assert.match(await page.locator('#toastText').innerText(),/another video/);assert.equal((await app.state()).videos[0].fingerprint,undefined);
      await app.context.close();console.log('PASS an unannounced registered file refuses unrelated same-length bytes');
    }
    if(!process.env.VERSIONS_P1_ONLY){
    {// Three renders while the browser may not read the file, each announced twice.
      const app=await begin(),{page}=app;await app.locked();await app.put('edit.wav',other);
      const same={durationMs:entry.durationMs,keepRanges:entry.keepRanges};
      for(let i=0;i<2;i++)await app.op({action:'open-video',videoId:'demo',render:same});
      assert.equal((await app.state()).videos.length,1,'nobody knows yet whether the file is new');
      await page.locator('#gateBtn').click();await version(page,2);await length(page,8);
      let state=await app.state();assert.deepEqual([on(state,'demo'),on(state,'demo.v1')],[['open-late'],['done-early']]);
      await app.put('edit.wav',third);for(let i=0;i<2;i++)await app.op({action:'open-video',videoId:'demo',render});
      await version(page,3);await page.locator('#gateBtn').click();await length(page,6);
      if(await page.locator('#waveformToggle').getAttribute('aria-pressed')==='false')await page.locator('#waveformToggle').click();else if(await page.locator('#buildWaveform').isVisible())await page.locator('#buildWaveform').click();
      await page.waitForFunction(()=>document.querySelector('#waveformCanvas').ariaBusy==='false');
      assert.equal(await page.locator('#waveformStatus').innerText(),'','The replacement waveform builds without a duration mismatch');
      assert.equal(await page.locator('#waveformCanvas').getAttribute('data-end-ms'),'6000','A chosen replacement resets the waveform length');
      state=await app.state();assert.deepEqual(state.videos.map(v=>v.id),['demo','demo.v1','demo.v2'],'announcing a render again adds nothing');
      assert.deepEqual([on(state,'demo'),on(state,'demo.v1'),on(state,'demo.v2')],[['open-late'],['done-early'],[]]);
      // An older version takes its own file only, not another video that is just as long.
      await app.put('unrelated.wav',unrelated);await app.put('edit-v1.wav',first);
      await page.evaluate(()=>new Promise(done=>{const open=indexedDB.open('video-review',1);open.onsuccess=()=>{const tx=open.result.transaction('kv','readwrite');for(const key of ['media:demo.v1','handle:demo.v1'])tx.objectStore('kv').delete(key);tx.oncomplete=()=>{open.result.close();done();};};}));
      await page.locator('#versionPicker .trigger').click();await page.locator('#versionPicker [role=option]').nth(2).click();await page.waitForFunction(()=>document.querySelector('#gateTitle').innerText==='Open version 1');
      await page.evaluate(()=>{window.pick='unrelated.wav';});await page.locator('#gateBtn').click();await page.locator('#toast.error.show').waitFor();assert.match(await page.locator('#toastText').innerText(),/another video/);
      await page.evaluate(()=>{window.pick='edit-v1.wav';});await page.locator('#gateBtn').click();await length(page,8);
      assert.equal((await app.state()).videos.length,3);assert.deepEqual([app.sent,app.errors],[[],[]]);await app.context.close();
      console.log('PASS three renders without permission to read the file, announced twice, and an unrelated video of the same length');
    }

    // The render and its transcript in both orders. The cut stays as long as it was, so only the file tells them apart.
    const cut={id:'cut-1',startMs:0,endMs:900,wordIds:['W1'],quote:'Welcome',kind:'words'},newWords={revision:'second',words:[{id:'N1',text:'Hello',startMs:0,endMs:700}]};
    for(const locked of [false,true])for(const wordsFirst of [false,true])for(const ranges of [{},{keepRanges:entry.keepRanges}]){
      const app=await begin({words:{...transcript,draftEdits:[cut]}}),{page}=app;if(locked)await app.locked();await app.put('edit.wav',other);
      const steps=[{action:'open-video',videoId:'demo',render:{durationMs:8000,...ranges}},{action:'set-transcript',videoId:'demo',transcript:{...newWords,fps:entry.fps,...ranges}}];
      for(const cmd of wordsFirst?steps.reverse():steps)await app.op(cmd);
      if(locked)await page.locator('#gateBtn').click();await version(page,2);
      const {transcripts,videos}=await app.state(),say=`${locked?'locked':'open'}, ${wordsFirst?'transcript':'render'} first`;
      assert.equal(videos.length,2,say);assert.deepEqual(transcripts['demo.v1'].words.map(w=>w.text),['Welcome','back'],say);assert.deepEqual(transcripts['demo.v1'].draftEdits.map(e=>e.id),['cut-1'],say);
      assert.deepEqual(transcripts.demo.words.map(w=>w.text),['Hello'],say);assert.deepEqual(transcripts.demo.draftEdits,[],say);
      assert.deepEqual(app.errors,[]);await app.context.close();
    }
    console.log('PASS words and cuts stay with their version, whichever comes first');

    {// A backup made right after a shorter render opens in another browser.
      const app=await begin(),{page}=app;await app.put('edit.wav',second);await app.op({action:'open-video',videoId:'demo',render});await version(page,2);
      await page.locator('#moreBtn').click();const download=page.waitForEvent('download');await page.locator('#backupBtn').click();const path=join(data,'backup.json');await (await download).saveAs(path);
      const fresh=await browserApp(size,{empty:true});
      await fresh.page.locator('#moreBtn').click();const chooser=fresh.page.waitForEvent('filechooser');await fresh.page.locator('#importBtn').click();await (await chooser).setFiles(path);await version(fresh.page,2);
      const state=await fresh.state();assert.deepEqual(state.videos.map(v=>[v.id,v.durationMs]),[['demo',6000],['demo.v1',8000]]);
      assert.deepEqual(state.transcripts['demo.v1'].words.map(w=>w.text),['Welcome','back']);assert.equal(state.transcripts.demo,undefined,'the words of the longer cut stay with it');
      assert.deepEqual([on(state,'demo'),on(state,'demo.v1')],[['open-late'],['done-early']]);assert.deepEqual([app.errors,fresh.errors],[[],[]]);await app.context.close();await fresh.context.close();
      console.log('PASS a backup made right after a shorter render opens in another browser');
    }

    for(const title of ['مراجعة الفيديو الطويل جدا للنسخة النهائية من العرض','とても長い動画タイトルの最終確認用バージョン']){// The bar keeps room for the video's name.
      const app=await begin({change:{title}}),{page}=app;await app.put('edit.wav',second);await app.op({action:'open-video',videoId:'demo',render});await version(page,2);
      await page.evaluate(()=>relay.onmessage({data:JSON.stringify({type:'status',connected:true,agents:[{client:'claude-code'}],waiting:false})}));
      await page.evaluate(()=>{document.querySelector('#resetLayout').disabled=false;});
      for(const width of [320,375,390,650,651,780,900,901]){
        await page.setViewportSize({width,height:800});
        const bar=await page.evaluate(()=>{const box=s=>document.querySelector(s).getBoundingClientRect();return {title:box('#videoTitle').width,more:box('#moreBtn').right,clear:box('#panelsBtn').left-box('#libraryBtn').right,wide:document.documentElement.scrollWidth};});
        assert.ok(bar.title>=59.5&&bar.more<=width&&bar.clear>=0&&bar.wide<=width,`${width}: ${JSON.stringify(bar)}`);
        if(shots&&[320,651].includes(width))await page.locator('header').screenshot({path:join(shots,`bar-${width}-${title.charCodeAt(0)}.png`)});
      }
      assert.deepEqual(app.errors,[]);await app.context.close();
    }
    console.log('PASS the bar keeps room for a long name from 320 pixels up, with an agent connected');

    const said=(state,id)=>(state.transcripts[id]?.words||[]).map(w=>w.text).join(' ');
    const words=(text,endMs=700)=>({revision:text,fps:entry.fps,words:[{id:'N1',text,startMs:0,endMs}]});
    const render8={durationMs:8000,keepRanges:entry.keepRanges};
    const backup=async(page,name)=>{await page.locator('#moreBtn').click();const download=page.waitForEvent('download');await page.locator('#backupBtn').click();const path=join(data,name);await (await download).saveAs(path);return path;};
    const opened=async path=>{const fresh=await browserApp(size,{empty:true});await fresh.page.locator('#moreBtn').click();const chooser=fresh.page.waitForEvent('filechooser');await fresh.page.locator('#importBtn').click();await (await chooser).setFiles(path);await fresh.page.waitForFunction(()=>document.querySelector('#versionSelect').selectedOptions[0]?.text.startsWith('Version'));return fresh;};
    const forget=(page,...keys)=>page.evaluate(keys=>new Promise(done=>{const open=indexedDB.open('video-review',1);open.onsuccess=()=>{const tx=open.result.transaction('kv','readwrite');for(const key of keys)tx.objectStore('kv').delete(key);tx.oncomplete=()=>{open.result.close();done();};};}),keys);
    const change=(page,id,keys)=>page.evaluate(({id,keys})=>new Promise(done=>{const open=indexedDB.open('video-review',1);open.onsuccess=()=>{const tx=open.result.transaction('kv','readwrite'),store=tx.objectStore('kv'),get=store.get('state');get.onsuccess=()=>{const state=get.result,v=state.videos.find(x=>x.id===id);for(const key of keys)delete v[key];store.put(state,'state');};tx.oncomplete=()=>{open.result.close();done();};};}),{id,keys});
    const choose=async(page,name)=>{await page.evaluate(name=>{window.pick=name;},name);await page.locator('#moreBtn').click();await page.locator('#otherFile').click();};

    for(const wordsFirst of [false,true]){// Two renders that look the same and a shorter one, all announced before the file was opened.
      const app=await begin({words:{...transcript,draftEdits:[cut]}}),{page}=app;await app.locked();
      const announce=async steps=>{for(const step of wordsFirst?steps.reverse():steps)await app.op(step);};
      await app.put('edit.wav',other);
      await announce([{action:'open-video',videoId:'demo',render:render8},{action:'set-transcript',videoId:'demo',transcript:{...words('Second'),keepRanges:entry.keepRanges}}]);
      let state=await app.state();assert.equal(state.videos.length,1);assert.equal(said(state,'demo'),'Welcome back','the version under review keeps its words');
      assert.deepEqual(state.transcripts.demo.draftEdits.map(e=>e.id),['cut-1'],'and its cuts');
      await app.put('edit.wav',third);
      // A transcript of another length has to come after its render; the app refuses it otherwise.
      for(const step of [{action:'open-video',videoId:'demo',render},{action:'set-transcript',videoId:'demo',transcript:{...words('Third'),keepRanges:render.keepRanges}}])await app.op(step);
      await page.locator('#gateBtn').click();await length(page,6);state=await app.state();
      const say=`${wordsFirst?'transcript':'render'} first`;
      assert.deepEqual(state.videos.map(v=>[v.id,v.durationMs,said(state,v.id)]),[['demo',6000,'Third'],['demo.v1',8000,'Welcome back'],['demo.v2',8000,'Second']],say);
      assert.deepEqual(state.transcripts['demo.v1'].draftEdits.map(e=>e.id),['cut-1'],say);assert.deepEqual(state.transcripts['demo.v2'].draftEdits||[],[],say);
      assert.deepEqual([on(state,'demo'),on(state,'demo.v1'),on(state,'demo.v2')],[['open-late'],['done-early'],[]],say);
      assert.deepEqual(app.errors,[]);await app.context.close();
    }
    console.log('PASS three renders announced before the file was opened each keep their own words and cuts');

    {// The agent sends the words of the version under review again, before a render that looks the same and a shorter one
     // that nobody opened in between.
      const sent={...transcript,fps:entry.fps,keepRanges:entry.keepRanges},app=await begin({words:{...sent,draftEdits:[cut]}}),{page}=app;await app.locked();await app.put('edit.wav',other);
      const same={action:'set-transcript',videoId:'demo',transcript:sent};
      for(const step of [same,{action:'open-video',videoId:'demo',render:render8}])await app.op(step);
      await app.put('edit.wav',third);await app.op({action:'open-video',videoId:'demo',render});
      await page.locator('#gateBtn').click();await version(page,3);await length(page,6);const state=await app.state();
      assert.deepEqual([said(state,'demo.v2'),said(state,'demo.v1')],['Welcome back','Welcome back']);
      assert.deepEqual(['demo.v1','demo.v2'].map(id=>(state.transcripts[id].draftEdits||[]).map(e=>e.id)),[['cut-1'],[]],'the cuts stay on the version they were made on');
      assert.deepEqual(app.errors,[]);await app.context.close();
      console.log('PASS the same words sent again leave the cuts with the older version');
    }

    {// A retry without a preview-cut field must keep the reviewer's work on the waiting version.
      const app=await begin(),{page}=app;await app.locked();await app.put('edit.wav',second);
      const same={...words('Second'),keepRanges:render.keepRanges};
      const savedCut={id:'early-cut',kind:'words',startMs:0,endMs:700,wordIds:['N1'],quote:'Second'};
      await app.op({action:'open-video',videoId:'demo',render});await app.op({action:'set-transcript',videoId:'demo',transcript:{...same,draftEdits:[savedCut]}});
      const cuts=(await app.state()).transcripts.demo.draftEdits;assert.equal(cuts.length,1);
      await app.op({action:'open-video',videoId:'demo',render});await app.op({action:'set-transcript',videoId:'demo',transcript:same});
      await page.locator('#gateBtn').click();await length(page,6);
      const state=await app.state();assert.equal(state.videos.length,2,'Retrying this render never creates another version');assert.deepEqual(state.transcripts.demo.draftEdits,cuts);
      assert.deepEqual(app.errors,[]);await app.context.close();console.log('PASS a repeated transcript without draft cuts keeps reviewer cuts on the same waiting version');
    }

    {// Four renders nobody opened in between, each with its own words, and every announcement made twice.
      const app=await begin(),{page}=app;await app.locked();
      const six={durationMs:6000,keepRanges:render.keepRanges},four={durationMs:4000,keepRanges:[[0,60],[120,180]]};
      for(const [text,file,next] of [['Second',second,six],['Third',third,six],['Fourth',silence(4,5),four]]){
        await app.put('edit.wav',file);
        for(const step of [{action:'open-video',videoId:'demo',render:next},{action:'set-transcript',videoId:'demo',transcript:{...words(text),keepRanges:next.keepRanges}}])await app.op(step);
      }
      await app.op({action:'open-video',videoId:'demo',render:four});
      await page.locator('#gateBtn').click();await length(page,4);const state=await app.state();
      assert.deepEqual(state.videos.map(v=>[v.id,v.durationMs,said(state,v.id)]),[['demo',4000,'Fourth'],['demo.v1',8000,'Welcome back'],['demo.v2',6000,'Second'],['demo.v3',6000,'Third']]);
      assert.deepEqual([on(state,'demo.v1'),on(state,'demo.v2'),on(state,'demo.v3')],[['done-early'],[],[]]);
      assert.deepEqual(app.errors,[]);await app.context.close();
      console.log('PASS four renders nobody opened in between keep all their words');
    }

    {// Identical words do not make different preview cuts interchangeable between waiting versions.
      const app=await begin(),{page}=app;await app.locked();
      const six={durationMs:6000,keepRanges:[[0,180]]},four={durationMs:4000,keepRanges:[[0,120]]};
      for(const [id,file,next] of [['second-cut',second,six],['third-cut',third,six],['fourth-cut',silence(4,5),four]]){
        await app.put('edit.wav',file);
        await app.op({action:'open-video',videoId:'demo',render:next});
        await app.op({action:'set-transcript',videoId:'demo',transcript:{...words('Identical'),keepRanges:next.keepRanges,draftEdits:[{id,kind:'words',startMs:0,endMs:700,wordIds:['N1'],quote:'Identical'}]}});
      }
      await page.locator('#gateBtn').click();await length(page,4);
      const state=await app.state();
      assert.deepEqual(['demo.v1','demo.v2','demo.v3','demo'].map(id=>(state.transcripts[id]?.draftEdits||[]).map(cut=>cut.id)),[[],['second-cut'],['third-cut'],['fourth-cut']]);
      assert.deepEqual(app.errors,[]);await app.context.close();
      console.log('PASS identical words with different preview cuts stay on each unopened version');
    }

    {// The hash a video was registered with belongs to its first version, and finds that file when nothing else is known.
      const sha256=createHash('sha256').update(first).digest('hex'),app=await begin({change:{sha256}}),{page}=app;
      await app.put('edit-v1.wav',first);await app.put('wrong.wav',unrelated);await app.put('edit.wav',second);await app.op({action:'open-video',videoId:'demo',render});await version(page,2);await length(page,6);
      await app.put('edit.wav',third);await app.op({action:'open-video',videoId:'demo',render:{durationMs:6000}});
      for(let i=0;i<50&&(await app.state()).videos.length<3;i++)await page.waitForTimeout(100); // Give queued version and transcript notifications a chance to run before checking the resulting or unchanged state.
      const hashes=Object.fromEntries((await app.state()).videos.map(v=>[v.id,v.sha256]));assert.deepEqual(hashes,{demo:sha256,'demo.v1':sha256,'demo.v2':undefined});
      await change(page,'demo.v1',['fingerprint','fileSize']);await forget(page,'handle:demo.v1','media:demo.v1');await page.reload();await length(page,6);
      await page.locator('#versionPicker .trigger').click();await page.locator('#versionPicker [role=option]').nth(2).click();await page.waitForFunction(()=>document.querySelector('#gateTitle').innerText==='Open version 1');
      await page.evaluate(()=>{window.pick='wrong.wav';});await page.locator('#gateBtn').click();await page.locator('#toast.error.show').waitFor();assert.match(await page.locator('#toastText').innerText(),/another video/);
      await page.evaluate(()=>{window.pick='edit-v1.wav';});await page.locator('#gateBtn').click();await length(page,8);
      assert.ok(!(await app.state()).videos.find(v=>v.id==='demo.v1').fileUnsure,'the hash settles it');
      assert.deepEqual(app.errors,[]);await app.context.close();
      console.log('PASS the registered hash stays with the first version and finds its file');
    }

    {// A render waits and the file the browser may read turns out to be the old one: another file can be chosen.
      const app=await begin(),{page}=app;page.on('dialog',d=>d.accept());await app.locked();
      await app.put('new.wav',other);await app.op({action:'open-video',videoId:'demo',render:render8});await app.op({action:'set-transcript',videoId:'demo',transcript:{...words('Second'),keepRanges:entry.keepRanges}});
      await page.locator('#gateBtn').click();await length(page,8);assert.equal((await app.state()).videos.length,1);
      await choose(page,'new.wav');await version(page,2);const state=await app.state();
      assert.deepEqual([said(state,'demo'),said(state,'demo.v1')],['Second','Welcome back']);
      assert.deepEqual(app.errors,[]);await app.context.close();
      console.log('PASS another file can be chosen while a render waits');
    }

    {// The reviewer chooses the old file while a render that looks the same waits, and then the right one.
      const app=await begin({words:{...transcript,draftEdits:[cut]}}),{page}=app;page.on('dialog',d=>d.accept()); // "You picked edit-v1.wav … Use it anyway?"
      await app.locked();await app.put('edit-v1.wav',first);await app.put('edit.wav',other);
      await app.op({action:'open-video',videoId:'demo',render:render8});await app.op({action:'set-transcript',videoId:'demo',transcript:{...words('Second'),keepRanges:entry.keepRanges}});
      await forget(page,'handle:demo','media:demo');await page.reload();await page.waitForFunction(()=>document.body.dataset.mode==='browser');
      await page.evaluate(()=>{window.pick='edit-v1.wav';});await page.locator('#gateBtn').click();await length(page,8);
      let state=await app.state();assert.equal(state.videos.length,1);assert.equal(said(state,'demo'),'Welcome back');
      await choose(page,'edit.wav');await version(page,2);state=await app.state();
      assert.deepEqual([said(state,'demo'),said(state,'demo.v1')],['Second','Welcome back']);assert.deepEqual([on(state,'demo'),on(state,'demo.v1')],[['open-late'],['done-early']]);
      await page.locator('#moreBtn').click();assert.equal(await page.locator('#otherFile').isVisible(),true,'a manual replacement stays available');
      assert.deepEqual(app.errors,[]);await app.context.close();
      console.log('PASS the old file chosen first, then the new one');
    }

    {// A transcript sent twice, with a cut near the end, before a shorter render without source ranges.
      const app=await begin(),{page}=app;await app.put('edit.wav',second);await app.op({action:'open-video',videoId:'demo',render});await version(page,2);await length(page,6);
      const late={...words('Late',5900),keepRanges:render.keepRanges,draftEdits:[{id:'cut-late',startMs:5000,endMs:5900,wordIds:['N1'],quote:'Late',kind:'words'}]};
      for(let i=0;i<2;i++)await app.op({action:'set-transcript',videoId:'demo',transcript:late});
      await app.put('edit.wav',silence(4,4));await app.op({action:'open-video',videoId:'demo',render:{durationMs:4000}});await version(page,3);await length(page,4);
      const fresh=await opened(await backup(page,'late.json')),state=await fresh.state();
      assert.deepEqual(state.videos.map(v=>[v.id,v.durationMs]),[['demo',4000],['demo.v1',8000],['demo.v2',6000]]);assert.equal(said(state,'demo.v2'),'Late');
      assert.deepEqual([app.errors,fresh.errors],[[],[]]);await app.context.close();await fresh.context.close();
      console.log('PASS a repeated transcript and a shorter render still make a backup that opens');
    }

    {// An older version nothing is known about takes the file it is given, and another one after that.
      const app=await begin(),{page}=app;await app.put('edit-v1.wav',first);await app.put('wrong.wav',unrelated);await app.put('edit.wav',second);await app.op({action:'open-video',videoId:'demo',render});await version(page,2);await length(page,6);
      const print=async()=>(await app.state()).videos.find(v=>v.id==='demo.v1').fingerprint,right=await print();assert.ok(right);
      await change(page,'demo.v1',['fingerprint','fileSize','sha256']);await forget(page,'handle:demo.v1','media:demo.v1');await page.reload();await length(page,6);
      await page.locator('#versionPicker .trigger').click();await page.locator('#versionPicker [role=option]').nth(1).click();await page.waitForFunction(()=>document.querySelector('#gateTitle').innerText==='Open version 1');
      await page.evaluate(()=>{window.pick='wrong.wav';});await page.locator('#gateBtn').click();await length(page,8);assert.notEqual(await print(),right);
      await choose(page,'edit-v1.wav');for(let i=0;i<50&&await print()!==right;i++)await page.waitForTimeout(100); // Give queued version and transcript notifications a chance to run before checking the resulting or unchanged state.
      assert.equal(await print(),right);await length(page,8);assert.equal((await app.state()).videos.length,2);
      assert.deepEqual(app.errors,[]);await app.context.close();
      console.log('PASS an older version without a fingerprint can still get the right file');
    }

    {// New words cannot silently move a half-typed note onto a different selection.
      const app=await begin(),{page}=app,word=i=>page.locator('.transcript-word').nth(i);
      await word(1).click();await page.locator('#transcriptNote').fill('half a thought');
      await app.op({action:'set-transcript',videoId:'demo',transcript:{...words('Corrected'),keepRanges:entry.keepRanges}});
      await page.waitForFunction(()=>document.querySelector('.transcript-word')?.textContent.trim()==='Corrected');
      assert.equal(await page.locator('.transcript-word.selected').count(),0,'changed words are not selected');
      await word(0).click();assert.equal(await page.locator('#transcriptNote').inputValue(),'half a thought');
      assert.deepEqual(app.errors,[]);await app.context.close();
      console.log('PASS new words keep a half-typed note for the next selection');
    }
    }
    }
    await stop(server);
  }
}finally{await browser?.close();for(const s of servers)s.kill();for(const t of temps)await rm(t,{recursive:true,force:true});}
