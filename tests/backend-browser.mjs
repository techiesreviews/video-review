// Isolated startup failures and Retry, using the real local server and synthetic libraries only.
// Needs Playwright. BACKEND_SHOTS saves desktop/phone screenshots in both colour schemes.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdir,mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {PYTHON} from './python.mjs';
import {waitForApp} from './local-app.mjs';
import {wav} from './wav.mjs';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=resolve('.');await mkdir('.scratch',{recursive:true});
const temp=await mkdtemp(resolve('.scratch/backend-browser-'));
const port=Number(process.env.BACKEND_PORT||8897),base=`http://127.0.0.1:${port}`;
const shots=process.env.BACKEND_SHOTS;
const media=join(temp,'local.wav');
await writeFile(media,wav(8000,8000*3));
await writeFile(join(temp,'manifest.json'),JSON.stringify([{id:'local-only',title:'Local fixture',label:'Local cut',path:media,fps:30,durationMs:3000}]));
await writeFile(join(temp,'comments.json'),JSON.stringify({comments:[{id:'local-note',videoId:'local-only',author:'you',text:'Local note retained',startMs:0,endMs:null,status:'open',createdAt:'2026-01-01T00:00:00Z',replies:[]}]}));
await mkdir(join(temp,'transcripts'));
await writeFile(join(temp,'transcripts/local-only.json'),JSON.stringify({revision:'original',words:[{id:'W1',text:'Local words retained',startMs:0,endMs:500}]}));
const originals=await Promise.all(['manifest.json','comments.json','transcripts/local-only.json'].map(async name=>[name,await readFile(join(temp,name),'utf8')]));
const server=spawn(PYTHON,[join(root,'server.py'),'--port',String(port),'--data-dir',temp],{cwd:root,stdio:'ignore'});
let browser;
try{
  await waitForApp(base,{tries:80});
  browser=await chromium.launch({headless:true});
  if(shots)await mkdir(shots,{recursive:true});
  // The new render arrives before its review details. Retry once those match.
  {
    const local=await browser.newPage();
    local.setDefaultTimeout(5000);
    let picks=0;
    local.on('filechooser',()=>picks++);
    await local.goto(base);
    await local.waitForFunction(()=>document.querySelector('#video').duration===3);
    await writeFile(media,wav(8000,8000*5));
    await local.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
    await local.locator('#gateBtn').waitFor();
    assert.equal(await local.locator('#gateBtn').innerText(),'Try again');
    if(shots)await local.screenshot({path:join(shots,'local-length.png')});
    const manifest=JSON.parse(originals[0][1]);
    manifest[0].durationMs=5000;
    await writeFile(join(temp,'manifest.json'),JSON.stringify(manifest));
    await local.locator('#gateBtn').click();
    await local.waitForFunction(()=>document.querySelector('#video').duration===5&&document.querySelector('#gate').hidden);
    await local.getByText('Local note retained',{exact:true}).waitFor();
    assert.equal(picks,0);
    await local.close();
    await writeFile(media,wav(8000,8000*3));
    await writeFile(join(temp,'manifest.json'),originals[0][1]);
    console.log('PASS local render and review details agree after Retry');
  }
  for(const width of [1440,390])for(const colorScheme of ['light','dark']){
    for(const populated of [false,true])for(const failure of ['network','503','json','404','browser']){
      const context=await browser.newContext({viewport:{width,height:width===390?844:960},colorScheme});
      await context.addInitScript(({populated})=>{
        // A made-up browser library at this origin; never connect a relay or an agent.
        window.WebSocket=class {readyState=0;};
        const seed=new Promise((resolve,reject)=>{
          const request=indexedDB.open('video-review',1);
          request.onupgradeneeded=()=>request.result.createObjectStore('kv');
          request.onsuccess=()=>{
            const db=request.result,tx=db.transaction('kv','readwrite');
            const store=tx.objectStore('kv'),existing=store.get('state');
            existing.onsuccess=()=>{if(existing.result===undefined)store.put({videos:populated?[{id:'browser-only',title:'Browser fixture',label:'Browser cut',durationMs:3000,fps:30}]:[],comments:[],transcripts:{}},'state');};
            tx.oncomplete=()=>{db.close();resolve();};tx.onerror=()=>reject(tx.error);
          };request.onerror=()=>reject(request.error);
        });
        const fetchOriginal=window.fetch;
        window.fetch=async(...args)=>{await seed;return fetchOriginal(...args);};
      },{populated});
      const page=await context.newPage();let recovered=false;
      await page.route('**/api/local',route=>{
        if(recovered)return route.continue();
        if(failure==='network')return route.abort('failed');
        return route.fulfill({status:failure==='404'?404:failure==='503'?503:200,contentType:'application/json',body:failure==='browser'?'{"local":false}':failure==='json'?'invalid JSON':'{}'});
      });
      await page.goto(base);
      const browserState=()=>page.evaluate(()=>new Promise((resolve,reject)=>{
        const request=indexedDB.open('video-review',1);
        request.onsuccess=()=>{
          const db=request.result,tx=db.transaction('kv','readonly'),get=tx.objectStore('kv').get('state');
          get.onsuccess=()=>resolve(get.result);tx.oncomplete=()=>db.close();tx.onerror=()=>reject(tx.error);
        };request.onerror=()=>reject(request.error);
      }));
      if(failure==='404'||failure==='browser'){
        await page.waitForFunction(()=>document.body.dataset.mode==='browser');
        if(populated)await page.waitForFunction(()=>document.querySelector('#videoTitle').textContent==='Browser fixture');
        assert.equal(await page.locator('#addVideo').getAttribute('hidden'),null);
        assert.equal(await page.locator('#addVideo').isVisible(),width===1440,'the existing phone layout hides header ghost buttons');
        assert.notEqual(await page.locator('#gateTitle').innerText(),'Review library unavailable');
        assert.deepEqual(await browserState(),{videos:populated?[{id:'browser-only',title:'Browser fixture',label:'Browser cut',durationMs:3000,fps:30}]:[],comments:[],transcripts:{}});
        console.log(`PASS ${width} ${colorScheme} ${failure} browser=${populated?'existing':'empty'}: intended browser fallback retained`);
        await context.close();continue;
      }
      await page.getByRole('button',{name:'Retry',exact:true}).waitFor();
      assert.equal(await page.locator('#gateTitle').innerText(),'Review library unavailable');
      assert.notEqual(await page.locator('body').getAttribute('data-mode'),'browser');
      assert.equal(await page.locator('#videoSelect option').count(),0);
      assert.equal(await page.locator('#addVideo').isVisible(),false);
      assert.equal(await page.locator('#toast.show').count(),0);
      assert.equal(await page.locator('#libraryBtn').isDisabled(),true);
      for(const id of ['backupBtn','importBtn','removeVideo'])assert.equal(await page.locator('#'+id).getAttribute('hidden'),'');
      const originalBrowser=await browserState();
      assert.deepEqual(originalBrowser.videos.map(v=>v.id),populated?['browser-only']:[]);
      if(shots&&!populated&&failure==='503')await page.screenshot({path:join(shots,`after-${colorScheme}-${width}.png`),fullPage:true});
      recovered=true;await page.getByRole('button',{name:'Retry',exact:true}).click();
      await page.waitForFunction(()=>document.body.dataset.mode==='local'&&document.querySelector('#videoTitle').textContent==='Local fixture');
      await page.getByText('Local words retained',{exact:true}).waitFor();
      if(width===390)await page.locator('.panel[data-on] [data-tab=comments]').click(); // On a phone the comments are a tab beside the text.
      await page.getByText('Local note retained',{exact:true}).waitFor();
      assert.equal(await page.locator('#gate').isVisible(),false);
      assert.deepEqual(await browserState(),originalBrowser,'browser library unchanged through Retry');
      for(const [name,original] of originals)assert.equal(await readFile(join(temp,name),'utf8'),original,`${name} unchanged`);
      console.log(`PASS ${width} ${colorScheme} ${failure} browser=${populated?'existing':'empty'}: unavailable, Retry restores local video/note/transcript`);
      await context.close();
    }
  }
  // A connected helper exposes a render without adding it to the saved library until opened.
  const page=await browser.newPage();
  page.setDefaultTimeout(8000);
  await page.route('**/api/local',route=>route.fulfill({json:{local:false}}));
  await page.routeWebSocket('**/api/tab/**',()=>{});
  const item={name:'Shapes.mp4',relPath:'04 Edit project/Shapes.mp4',transcriptRel:'04 Edit project/Shapes.words.json'};
  const headers={'Access-Control-Allow-Origin':'*'};
  await page.route('http://127.0.0.1:47830/**',route=>{
    const url=new URL(route.request().url());
    const responses={
      '/api/health':{ok:true},'/api/videos':{videos:[{id:'example'}]},'/api/active':{id:'example'},
      '/api/videos/example/media':{items:[item]},'/api/videos/example/file':[['Shapes',0.1,0.4]]
    };
    if(url.pathname==='/api/videos/example/media-stream'){
      assert.equal(url.searchParams.get('rel'),item.relPath);
      return route.fulfill({headers,path:join(root,'web/demo/shapes.mp4')});
    }
    // Like the real helper: a short question gets the newest event number, and the long wait for news stays open.
    if(url.pathname==='/api/events/poll'){
      if(route.request().postDataJSON().timeoutMs>1000)return;
      return route.fulfill({headers,json:{seq:0,events:[]}});
    }
    const json=responses[url.pathname];
    return route.fulfill({headers,status:json?200:404,json:json||{}});
  });
  await page.goto(base);
  await page.locator('#libraryBtn').click();
  await page.locator('.library-open',{hasText:'Shapes.mp4'}).click();
  await page.waitForFunction(()=>document.querySelector('#video').readyState>=2);
  assert.equal(await page.locator('#video').getAttribute('crossorigin'),'anonymous');
  assert.equal(await page.locator('.transcript-word').innerText(),'Shapes');
  await page.reload();
  await page.waitForFunction(()=>document.querySelector('#video').readyState>=2);
  await page.locator('#libraryBtn').click();
  assert.equal(await page.locator('.library-open').count(),1);
  await page.close();
  await checkStudioChoice(browser);
  await checkPlayhead(browser);
  console.log('RESULT: ok backend-browser 24 failure/recovery checks, 16 hosted fallback checks helper playback and playhead updates');
}finally{
  await browser?.close();
  server.kill();await new Promise(resolve=>server.once('exit',resolve));
  await rm(temp,{recursive:true,force:true});
}

// The bar's menu and the review follow the same Studio video, also after a refusal and a restart.
async function checkStudioChoice(browser){
  const page=await browser.newPage();
  page.setDefaultTimeout(8000);
  let active='',refuse=true,poll;
  const opened=[];
  const headers={'Access-Control-Allow-Origin':'*'};
  await page.route('**/api/local',route=>route.fulfill({json:{local:false}}));
  await page.routeWebSocket('**/api/tab/**',()=>{});
  await page.route('http://127.0.0.1:47830/**',route=>{
    const request=route.request(),path=new URL(request.url()).pathname;
    const media=path.match(/^\/api\/videos\/(.+)\/media$/);
    if(media)opened.push(media[1]);
    if(path==='/api/active'&&request.method()==='POST'){
      if(refuse)return route.fulfill({headers,status:409,json:{}});
      active=request.postDataJSON().id;
    }
    if(path==='/api/events/poll'){
      if(request.postDataJSON().timeoutMs>1000){poll=route;return;}
      return route.fulfill({headers,json:{seq:5,events:[]}});
    }
    const json={'/api/health':{ok:true},'/api/videos':{videos:[{id:'one',title:'One'},{id:'two',title:'Two'}]},'/api/active':{id:active}}[path];
    return route.fulfill({headers,status:media||json?200:404,json:media?{items:[]}:json||{}});
  });
  await page.goto(base);
  const select=page.locator('techies-suite .video-select');
  await page.locator('techies-suite .trigger').click();
  await page.waitForFunction(()=>document.querySelector('techies-suite').shadowRoot.querySelectorAll('.video-select option').length===3);
  assert.equal(await select.locator('option:checked').innerText(),'No video selected');
  assert.deepEqual(opened.filter(Boolean),[],'nothing opens without a choice');
  await select.selectOption('two');
  await page.getByText('Studio could not open that video.').waitFor();
  assert.equal(await select.inputValue(),'');
  assert.deepEqual(opened,[],'a refused video never opens');
  refuse=false;
  const two=page.waitForRequest('**/api/videos/two/media');
  await select.selectOption('two');
  await two;
  // The helper starts again with another video.
  active='one';
  const one=page.waitForRequest('**/api/videos/one/media');
  await poll.fulfill({headers,json:{seq:1,reset:true,events:[]}});
  await one;
  assert.equal(await select.inputValue(),'one');
  await page.close();
  console.log('PASS the menu and the review follow the same Studio video');
}

// A hosted review in a fresh browser with a stand-in relay.
async function checkPlayhead(browser){
  const page=await browser.newPage();
  await page.route('**/api/local',route=>route.fulfill({json:{local:false}}));
  await page.route(base+'/',route=>route.fulfill({contentType:'text/html',body:'<!doctype html>'}));
  await page.goto(base);
  const result=await page.evaluate(async()=>{
    const wait=ms=>new Promise(done=>setTimeout(done,ms));
    window.WebSocket=class{
      readyState=1;
      sent=[];
      constructor(){window.socket=this;setTimeout(()=>this.onopen());}
      send(text){const msg=JSON.parse(text);if(msg.type!=='hello')this.sent.push(msg);}
      receive(msg){this.onmessage({data:JSON.stringify(msg)});}
    };
    const {openBackend}=await import('/backend.js');
    const app=await openBackend({});
    const video={id:'v',title:'V',label:'V',durationMs:8000,fps:30};
    app.videos().push(video,{...video,id:'w'});
    await new Promise(done=>{
      const open=indexedDB.open('video-review');
      open.onsuccess=()=>{
        const tx=open.result.transaction('kv','readwrite');
        tx.objectStore('kv').put({videos:[video],comments:[]},'state');
        tx.oncomplete=()=>{open.result.close();done();};
      };
    });
    await app.load();
    for(let i=0;i<200&&!window.socket;i++)await wait(10);
    const status={type:'status',connected:true,playheadUpdates:true};
    const seek=playheadMs=>app.setView({videoId:'v',playheadMs});
    seek(0);
    socket.receive(status);
    seek(123);await wait(230);
    const first=socket.sent.slice();
    socket.receive({type:'need-context',snapshot:first[0].snapshot});
    const resent=socket.sent.at(-1);
    video.fileName='changed.wav';
    seek(234);await wait(230);
    const file=socket.sent.at(-1);
    app.setView({videoId:'w',playheadMs:10});await wait(230);
    const switched=socket.sent.at(-1);
    seek(234);await wait(230);
    await app.apply({action:'add',videoId:'v',startMs:234,text:'Keep this'});
    seek(300);await wait(230);
    const edit=socket.sent.at(-1);
    socket.receive({type:'status',connected:true});
    seek(345);await wait(230);
    const legacy=socket.sent.at(-1);
    socket.receive(status);
    seek(456);
    const old=socket;
    old.readyState=3;old.onclose();
    window.dispatchEvent(new Event('online'));
    await wait(230);
    old.receive(status);
    const early=socket.sent.length;
    socket.receive(status);
    const reconnect=socket.sent.at(-1);
    seek(567);socket.receive({...status,connected:false});
    await wait(230);
    return {first,resent,file,switched,edit,legacy,early,reconnect,afterDisconnect:socket.sent.length};
  });
  assert.equal(result.first[0].type,'context');
  assert.deepEqual(result.first[1],{type:'playhead',snapshot:result.first[0].snapshot,playheadMs:123});
  assert.equal(result.resent.state.view.playheadMs,123);
  assert.notEqual(result.resent.snapshot,result.first[0].snapshot);
  assert.equal(result.file.state.videos[0].fileName,'changed.wav');
  assert.equal(result.switched.state.view.videoId,'w');
  assert.equal(result.edit.state.comments[0].text,'Keep this');
  assert.equal(result.edit.state.view.playheadMs,300);
  assert.equal(result.legacy.state.view.playheadMs,345);
  assert.equal(result.early,0);
  assert.equal(result.reconnect.state.view.playheadMs,456);
  assert.equal(result.afterDisconnect,1);
  await page.close();
}
