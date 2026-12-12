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

/** A silent recording of a given length, so every version has a length of its own. */
function silence(seconds){const rate=8000,frames=rate*seconds,wav=Buffer.alloc(44+frames*2);
  wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(rate,24);wav.writeUInt32LE(rate*2,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(frames*2,40);return wav;}
// Version 1 is 8 seconds. Version 2 leaves out its third and fourth second.
const first=silence(8),second=silence(6),render={durationMs:6000,keepRanges:[[0,60],[120,240]]};
const note=(id,text,startMs,status)=>({id,videoId:'demo',author:'you',text,startMs,endMs:null,status,category:'edit',createdAt:'2026-01-01T00:00:00Z',replies:[]});
const comments=[note('open-late','Bring the logo in here',5000,'open'),note('done-early','Lower the music',1000,'done')];
const entry={id:'demo',title:'Synthetic demo',label:'Rough cut',fps:30,durationMs:8000,keepRanges:[[0,240]]};
const transcript={revision:'synthetic',words:[{id:'W1',text:'Welcome',startMs:0,endMs:900},{id:'W2',text:'back',startMs:5000,endMs:5600}]};

const servers=[];
async function serve(data){
  const server=spawn(python,[join(root,'server.py'),'--port',String(port),'--data-dir',data],{cwd:root,stdio:'ignore'});servers.push(server);
  for(let i=0;i<80;i++){try{if((await fetch(base+'/api/local')).ok)return server;}catch{}await new Promise(r=>setTimeout(r,100));}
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
  const button=page.locator('#versionsBtn'),menu=page.locator('#versionsMenu'),phone=width<700;
  const see=async key=>{if(phone)await page.locator(`.panel[data-on] [data-tab=${key}]`).click();};
  const shot=async label=>{if(shots)await page.screenshot({path:join(shots,`${name}-${width}-${label}.png`)});};
  const text=async()=>(await page.locator('.comment').allInnerTexts()).join('\n');
  const seconds=n=>page.waitForFunction(n=>Math.round(document.querySelector('#video').duration)===n,n);
  const show=async status=>{await see('comments');await page.locator(`[data-filter=${status}]`).click();};

  await page.waitForFunction(()=>document.querySelector('#versionsBtn').innerText.trim()==='Version 2');await seconds(6);
  await show('open');assert.match(await text(),/Bring the logo in here/);assert.match(await text(),/0:03/,'moved to its place in the new cut');
  await show('done');assert.doesNotMatch(await text(),/Lower the music/);await show('open');
  await button.click();
  assert.deepEqual((await menu.locator('button').allInnerTexts()).map(t=>t.replace(/\s+/g,' ').trim()),['Version 2 0:06','Version 1 0:08'],'newest first');
  assert.equal(await menu.locator('[aria-pressed=true]').innerText().then(t=>t.includes('Version 2')),true);
  const box=await menu.boundingBox();assert.ok(box.x>=0&&box.x+box.width<=width,'the list stays on the screen');
  await shot('list');

  await menu.getByRole('button',{name:/Version 1/}).click();await seconds(8);
  assert.equal((await button.innerText()).trim(),'Version 1');assert.equal(await menu.isVisible(),false);
  await show('open');assert.doesNotMatch(await text(),/Bring the logo in here/);await show('done');assert.match(await text(),/Lower the music/);
  await shot('older');
  await page.reload();await page.waitForFunction(()=>document.querySelector('#versionsBtn').innerText.trim()==='Version 1');await seconds(8);

  // The keyboard opens the list on the version in view, and Escape goes back to the button.
  await button.focus();await page.keyboard.press('Enter');assert.match(await page.evaluate(()=>document.activeElement.innerText),/Version 1/);
  await page.keyboard.press('Escape');assert.equal(await page.evaluate(()=>document.activeElement.id),'versionsBtn');
  await button.click();await menu.getByRole('button',{name:/Version 2/}).click();await seconds(6);assert.equal((await button.innerText()).trim(),'Version 2');
  await page.locator('#libraryBtn').click();await page.locator('.library-open').first().waitFor();assert.equal(await page.locator('.library-open').count(),1,'the library lists the video once');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'nothing runs off the screen');
  await page.keyboard.press('Escape');
}

let browser;const temps=[];
try{
  browser=await chromium.launch({headless:true});if(shots)await mkdir(shots,{recursive:true});
  for(const width of [1440,390]){
    const size={viewport:{width,height:width===390?844:900},hasTouch:width===390};
    {// Offline app: the agent renames the reviewed file, renders under its name and calls open_video.
      const data=await mkdtemp(resolve('.scratch/versions-browser-'));temps.push(data);const media=join(data,'edit.wav');
      await writeFile(media,first);await mkdir(join(data,'transcripts'));
      await writeFile(join(data,'manifest.json'),JSON.stringify([{...entry,path:media,fileSize:first.length,fingerprint:createHash('sha256').update(first).digest('hex')}]));await writeFile(join(data,'comments.json'),JSON.stringify({comments}));
      await writeFile(join(data,'transcripts/demo.json'),JSON.stringify(transcript));
      const server=await serve(data),context=await browser.newContext(size),page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
      await page.goto(base);await page.waitForFunction(()=>Math.round(document.querySelector('#video').duration)===8);
      assert.equal(await page.locator('#versionsBtn').isVisible(),false,'a stored video with one version looks as it did');
      const agent=agentFor(data);await agent.start();
      await rename(media,join(data,'edit-v1.wav'));await writeFile(media,second);
      await agent.tool('open_video',{videoId:'demo',...render});
      await checkVersions(page,{width,name:'offline'});
      assert.ok((await readFile(join(data,'edit-v1.wav'))).equals(first),'the old file is untouched');
      assert.deepEqual(errors,[]);console.log(`PASS ${width} offline app: list, older version, comments and way back`);
      await agent.stop();await context.close();await stop(server);
    }
    {// Browser app: the same steps on files this browser has a handle to, with the relay bringing the agent's call.
      const data=await mkdtemp(resolve('.scratch/versions-browser-'));temps.push(data);
      const server=await serve(data),context=await browser.newContext(size),page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
      const sent=[];page.on('request',r=>{if(r.method()!=='GET')sent.push(r.url());});
      await page.route('**/api/local',route=>route.fulfill({json:{local:false}}));
      await page.addInitScript(({entry,comments,transcript})=>{
        window.WebSocket=class{readyState=1;sent=[];constructor(){window.relay=this;setTimeout(()=>this.onopen?.());}send(text){this.sent.push(JSON.parse(text));}close(){}};
        window.showOpenFilePicker=async()=>[await (await navigator.storage.getDirectory()).getFileHandle(window.pick||'edit.wav')];
        const seed=new Promise((done,fail)=>{const open=indexedDB.open('video-review',1);open.onupgradeneeded=()=>open.result.createObjectStore('kv');open.onerror=()=>fail(open.error);
          open.onsuccess=()=>{const db=open.result,tx=db.transaction('kv','readwrite'),store=tx.objectStore('kv'),had=store.get('state');had.onsuccess=()=>{if(!had.result)store.put({videos:[{...entry,fileName:'edit.wav'}],comments,transcripts:{demo:transcript}},'state');};tx.oncomplete=()=>{db.close();done();};};});
        const real=window.fetch;window.fetch=async(...args)=>{await seed;return real(...args);};
        window.putFile=async(name,bytes)=>{const file=await (await navigator.storage.getDirectory()).getFileHandle(name,{create:true}),out=await file.createWritable();await out.write(new Uint8Array(bytes));await out.close();};
      },{entry,comments,transcript});
      await page.goto(base);await page.waitForFunction(()=>document.body.dataset.mode==='browser');
      await page.evaluate(bytes=>putFile('edit.wav',bytes),[...first]);await page.evaluate(bytes=>putFile('edit-v1.wav',bytes),[...first]);
      await page.locator('#gateBtn').click();await page.waitForFunction(()=>Math.round(document.querySelector('#video').duration)===8);
      assert.equal(await page.locator('#versionsBtn').isVisible(),false,'a stored video with one version looks as it did');
      await page.evaluate(bytes=>putFile('edit.wav',bytes),[...second]);
      const answer=await page.evaluate(async render=>{await relay.onmessage({data:JSON.stringify({type:'op',op:{id:'op-1',cmd:{action:'open-video',videoId:'demo',render}}})});return relay.sent.find(m=>m.type==='op-result');},render);
      assert.ok(answer.ok,answer.error);
      await page.waitForFunction(()=>document.querySelector('#versionsBtn').innerText.trim()==='Version 2');
      // The older version asks once for the file the agent renamed, and refuses the new one in its place.
      await page.locator('#versionsBtn').click();await page.locator('#versionsMenu button').nth(1).click();
      await page.waitForFunction(()=>document.querySelector('#gateTitle').innerText==='Open version 1'||Math.round(document.querySelector('#video').duration)===8);
      const asked=await page.locator('#gate').isVisible();
      if(asked){
        if(shots)await page.screenshot({path:join(shots,`browser-${width}-gate.png`)});
        await page.locator('#gateBtn').click();await page.locator('#toast.error.show').waitFor();assert.match(await page.locator('#toastText').innerText(),/version 2/);
        await page.evaluate(()=>{window.pick='edit-v1.wav';});await page.locator('#gateBtn').click();await page.waitForFunction(()=>Math.round(document.querySelector('#video').duration)===8);
      }
      await page.locator('#versionsBtn').click();await page.locator('#versionsMenu button').first().click();
      await checkVersions(page,{width,name:'browser'});
      assert.deepEqual(sent,[],'nothing is uploaded');assert.deepEqual(errors,[]);console.log(`PASS ${width} browser app: list, older version${asked?' (asked for its file once)':''}, comments and way back`);
      await context.close();await stop(server);
    }
  }
}finally{await browser?.close();for(const s of servers)s.kill();for(const t of temps)await rm(t,{recursive:true,force:true});}
