// One small made-up review, open in a real page: hosted (comments in the browser) or against the local app. Shared by
// the browser checks that need both (tests/typed-words-browser.mjs, tests/cuts-stay-browser.mjs).
import {execFileSync,spawn} from 'node:child_process';
import {mkdir,mkdtemp,readFile,rename,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright';

const PYTHON=process.env.VIDEO_REVIEW_PYTHON||(process.platform==='win32'?'python':'python3');
export const video={id:'v',title:'Review',label:'Cut',durationMs:8000,fps:30,keepRanges:[[0,240]]},other={...video,id:'w',title:'Another video',label:'Other'};
export const mine={id:'mine',videoId:'v',startMs:1000,endMs:null,category:'edit',status:'open',author:'you',text:'Mine',createdAt:'2026-01-01T00:00:00Z',replies:[]};
export const second={...mine,id:'second',startMs:2000,text:'Second'};
export const words=[0,1,2,3].map(i=>({id:'W'+i,text:'word'+i,startMs:i*1000+50,endMs:i*1000+900}));
export const transcripts={v:{words,cuts:[],revision:'synthetic'}};
const wav=Buffer.alloc(44+8000*8*2);
wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);wav.writeUInt32LE(16000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(wav.length-44,40);

const temp=await mkdtemp(join(tmpdir(),'video-review-pages-')),browser=await chromium.launch();
/** Ends the browser and clears the made-up reviews. */
export const closeAll=async()=>{await browser.close();await rm(temp,{recursive:true,force:true});};
export const pause=ms=>new Promise(done=>setTimeout(done,ms));
export const until=async(what,test)=>{for(let i=0;i<60;i++){if(await test())return;await pause(100);}throw Error(`Never happened: ${what}`);};
export const card=(page,id)=>page.locator(`.comment[data-id="${id}"]`);
export const button=(box,name)=>box.getByRole('button',{name,exact:true});
export const openBox=async(page,id,name)=>{const box=card(page,id);await box.hover();await button(box,name).click();const typing=box.locator('.edit-box');await typing.waitFor();
  await until('the box takes the focus',()=>typing.evaluate(n=>document.activeElement===n));return box;}; // It takes the focus a moment after it shows.
export const composer=page=>page.locator('#noteText');
export const wants=page=>page.locator('#agentWants');

/** One open review in a fresh browser: page, other() for a second tab, saved() and cuts() for the comments and
 * preview cuts in the store, ask() for an agent's open_video, sendWords() for its set_transcript. */
export async function hosted(width,colorScheme){
  const context=await browser.newContext({viewport:{width,height:844},hasTouch:width===390,isMobile:width===390,colorScheme}),errors=[];
  let ws,n=0;const answers=new Map();
  // On the context, so a page that another page opens has them too.
  await context.addInitScript(()=>{delete window.showOpenFilePicker;});
  await context.route('**/*',route=>{const {hostname,pathname}=new URL(route.request().url());
    if(hostname!=='review.example')return route.abort();
    if(pathname==='/api/local')return route.fulfill({json:{local:false}});
    return route.fulfill({path:'web'+(pathname==='/'?'/index.html':pathname)});});
  await context.routeWebSocket('**/api/tab/**',socket=>{ws=socket;socket.onMessage(text=>{const msg=JSON.parse(text);if(msg.type==='op-result')answers.get(msg.id)?.(msg);});socket.send(JSON.stringify({type:'status',connected:true,agents:[],waiting:true}));});
  const tab=async({deaf=false}={})=>{
    const page=await context.newPage();page.setDefaultTimeout(5000);page.on('pageerror',e=>errors.push(e.message));
    // A deaf tab has not heard yet what another tab saved.
    if(deaf)await page.addInitScript(()=>{window.BroadcastChannel=class{postMessage(){}close(){}};});
    await page.goto('https://review.example');return page;
  };
  const page=await tab();
  await page.locator('#moreBtn').click();const chooser=page.waitForEvent('filechooser');await page.locator('#importBtn').click();
  await (await chooser).setFiles({name:'review.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({videos:[video,other],comments:[mine,second],transcripts}))});
  await page.waitForFunction(()=>document.querySelector('#videoTitle').textContent==='Review');
  const stored=()=>page.evaluate(()=>new Promise(done=>{const open=indexedDB.open('video-review');open.onsuccess=()=>{const read=open.result.transaction('kv').objectStore('kv').get('state');read.onsuccess=()=>{open.result.close();done(read.result);};};}));
  return {page,errors,mode:'hosted',other:tab,
    saved:async()=>(await stored()).comments,cuts:async()=>(await stored()).transcripts.v.draftEdits??[],
    ask:cmd=>new Promise(done=>{const id='op'+n++;answers.set(id,done);ws.send(JSON.stringify({type:'op',op:{id,cmd:{action:'open-video',atMs:null,commentId:null,render:{},...cmd}}}));}),
    /** A new render with the same length and words, which no page hears of. */
    newRender:()=>page.evaluate(async()=>{const {applyRender}=await import('/versions.js');await new Promise(done=>{const open=indexedDB.open('video-review');open.onsuccess=()=>{const store=open.result.transaction('kv','readwrite').objectStore('kv'),read=store.get('state');
      read.onsuccess=()=>{applyRender(read.result,'v',{},{newFile:true,stamp:new Date().toISOString()});store.put(read.result,'state').onsuccess=()=>{open.result.close();done();};};};});}),
    sendWords(transcript){return this.ask({action:'set-transcript',videoId:'v',transcript});},
    close:()=>context.close()};
}
const SET_TRANSCRIPT=`import json,sys
from pathlib import Path
import mcp_server as m
m.DATA=Path(sys.argv[1])
r=m.handle({'method':'tools/call','params':{'name':'set_transcript','arguments':{'videoId':'v','transcript':json.loads(sys.argv[2])}}})
print(json.dumps({'ok':not r.get('isError'),'said':r['content'][0]['text']}))`;
export async function local(width,colorScheme){
  const data=await mkdtemp(join(temp,'local-')),media=join(data,'silence.wav'),errors=[];
  const put=async(name,value)=>{await writeFile(join(data,name+'.new'),JSON.stringify(value));await rename(join(data,name+'.new'),join(data,name));};
  await writeFile(media,wav);await mkdir(join(data,'transcripts'));
  await put('manifest.json',[video,other].map(v=>({...v,path:media})));await put('comments.json',{comments:[mine,second]});await put('transcripts/v.json',transcripts.v);
  const server=spawn(PYTHON,['-u','server.py','--port','0','--data-dir',data],{windowsHide:true,stdio:['ignore','pipe','ignore']});
  const gone=new Promise(done=>server.once('exit',done));
  const base=await new Promise((done,fail)=>{let said='';server.stdout.on('data',text=>{said+=text;const url=said.match(/http:\S+/)?.[0];if(url)done(url);});server.once('error',fail);});
  const context=await browser.newContext({viewport:{width,height:844},hasTouch:width===390,isMobile:width===390,colorScheme});
  const tab=async({deaf=false}={})=>{const page=await context.newPage();page.setDefaultTimeout(6000);if(deaf)await page.addInitScript(()=>{window.setInterval=()=>0;});page.on('pageerror',e=>errors.push(e.message));await page.goto(base);await page.waitForFunction(()=>document.querySelector('#videoTitle').textContent!=='Video Review'&&document.querySelector('#video').readyState>=1);return page;};
  const page=await tab().catch(error=>{server.kill();throw error;}); // A page that never opens must not leave its server behind.
  if(await page.locator('#videoTitle').textContent()!=='Review'){await page.locator('#videoSelect').evaluate(n=>{n.value='v';n.onchange({target:n});});await page.waitForFunction(()=>document.querySelector('#videoTitle').textContent==='Review');}
  return {page,errors,mode:'local',other:async options=>{const p=await tab(options);if(await p.locator('#videoTitle').textContent()!=='Review')throw Error('wrong video');return p;},
    saved:async()=>JSON.parse(await readFile(join(data,'comments.json'),'utf8')).comments,
    cuts:async()=>JSON.parse(await readFile(join(data,'transcripts/v.json'),'utf8')).draftEdits??[],
    newRender:async()=>{execFileSync(PYTHON,['-c',SET_TRANSCRIPT,data,JSON.stringify(transcripts.v)],{windowsHide:true});const other=Buffer.from(wav);other.writeInt16LE(1,44);await writeFile(media,other);
      execFileSync(PYTHON,['-c',"import sys;from pathlib import Path;import review_store as s;s.update_render(Path(sys.argv[1]),'v',8000,[[0,240]])",data],{windowsHide:true});},
    sendWords:async transcript=>JSON.parse(execFileSync(PYTHON,['-c',SET_TRANSCRIPT,data,JSON.stringify(transcript)],{encoding:'utf8',windowsHide:true})),
    change:edit=>readFile(join(data,'comments.json'),'utf8').then(text=>{const all=JSON.parse(text);edit(all.comments);return put('comments.json',all);}),
    ask:async cmd=>{await put('view-request.json',{id:crypto.randomUUID(),atMs:null,commentId:null,...cmd,createdAt:new Date().toISOString()});await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));return {ok:true};},
    /** Keeps comment saves waiting until go(); lose: the app saves it, but the answer never comes back. reads: the comments can still be read. */
    hold:async({lose=false,fail=false,reads=!lose&&!fail}={})=>{
      const end=answer=>answer.catch(()=>{}); // The page may have been loaded again since: nobody waits for the answer.
      let go,sent=0;const gate=new Promise(done=>go=done);
      const handle=async route=>{if(route.request().method()!=='POST')return reads?route.fallback():route.abort();sent++;if(lose){await route.fetch();await gate;return end(route.abort());}await gate;return end(fail?route.abort():route.continue());};
      await page.route('**/api/comments',handle);
      return {go,sent:()=>sent,stop:()=>page.unroute('**/api/comments',handle)};
    },
    close:async()=>{await context.close();server.kill();await gone;}};
}
