// Markers, Undo, labels changed in another tab, malformed backups, keyboard focus and touch sizes (TOOLS-608).
// Synthetic backups in fresh browsers, with no network or real review data. Needs Playwright and ffmpeg. Every check runs, so one failure does not hide another.
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {mkdir,mkdtemp,readFile,rename,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright';
import {waitForApp} from './local-app.mjs';
import {PYTHON} from './python.mjs';
import {load,serveWeb} from './serve-web.mjs';

const video={id:'v',title:'Review',label:'Cut',durationMs:7200000,fps:30};
const mine={id:'mine',videoId:'v',startMs:1000,endMs:null,category:'edit',status:'open',text:'Mine',createdAt:'2026-01-01T00:00:00Z',replies:[]};
const agents={...mine,id:'agents',author:'ai',startMs:0,text:'From the agent'};
const temp=await mkdtemp(join(tmpdir(),'video-comment-fixes-'));
/** A tiny made-up video of this many seconds, offered under the name the review knows. */
async function clip(seconds){
  const path=join(temp,`${seconds}.mp4`);
  const made=spawnSync('ffmpeg',['-v','error','-y','-f','lavfi','-i',`color=c=0x1b1f3b:s=320x180:r=30:d=${seconds}`,'-c:v','libx264','-preset','ultrafast','-pix_fmt','yuv420p',path],{windowsHide:true,encoding:'utf8'});
  assert.equal(made.status,0,made.stderr);
  return {name:'cut.mp4',mimeType:'video/mp4',buffer:await readFile(path)};
}
const tenSeconds=await clip(10),fiveSeconds=await clip(5);
const browser=await chromium.launch();
let failed=0;

// A deaf tab does not hear what the other tabs save: the moment before their message arrives, made to last.
async function open(context,relay=()=>{},{deaf=false}={}){
  const page=await context.newPage();
  if(deaf)await page.addInitScript(()=>{window.BroadcastChannel=class{postMessage(){}close(){}};});
  // Playwright can answer a plain file input, not the browser's own file picker.
  await page.addInitScript(()=>{delete window.showOpenFilePicker;});
  page.setDefaultTimeout(5000);
  page.errors=[];page.on('pageerror',error=>page.errors.push(error.message));
  await page.route('**/*',serveWeb);
  await page.routeWebSocket('**/api/tab/**',relay);
  await page.goto('https://review.example');
  return page;
}
const showComments=async page=>{if(page.viewportSize().width<600)await page.locator('.panel[data-on] [data-tab=comments]').tap();await page.locator('#noteText').waitFor();};
const playVideo=async page=>{await page.locator('#video').evaluate(async video=>{video.muted=true;await video.play();});assert.equal(await page.locator('#video').evaluate(video=>video.paused),false,'the video really plays before replacement');};
const card=(page,id)=>page.locator(`.comment[data-id="${id}"]`);
const button=(box,name)=>box.getByRole('button',{name,exact:true});
const openLabels=async box=>{await box.hover();await button(box,'Labels').click();await box.locator('.edit-row').waitFor();};
const press=async(page,box,name)=>{await button(box,name).focus();await page.keyboard.press('Enter');};
const focused=page=>page.evaluate(()=>{const n=document.activeElement;return n.id||n.querySelector(':scope>select')?.id||[n.closest('.comment')?.dataset.id,n.textContent].join(' ');});

async function check(name,comments,run,extra={}){
  if(process.env.COMMENT_FIXES_FILTER&&!name.includes(process.env.COMMENT_FIXES_FILTER))return;
  for(const width of [1440,390]){
    const context=await browser.newContext({viewport:{width,height:844},hasTouch:width===390,isMobile:width===390});
    try{
      const page=await open(context);
      await load(page,{videos:[video],comments,...extra});
      await showComments(page);await card(page,comments[0].id).waitFor();
      await run(page,context,width);
      assert.deepEqual(page.errors,[]);
      console.log(`PASS ${name} at ${width}`);
    }catch(error){failed++;console.log(`FAIL ${name} at ${width}: ${error.message.split('\n').slice(0,18).join(' ')}`);}
    finally{await context.close();}
  }
}

if(!process.env.COMMENT_FIXES_FILTER||process.env.COMMENT_FIXES_FILTER==='Add video'){
  const context=await browser.newContext();
  try{
    const page=await open(context);
    const choose=async file=>{
      const picker=page.waitForEvent('filechooser');
      await page.locator('#libraryBtn').click();
      await page.locator('#libraryAdd').click();
      await (await picker).setFiles(file);
      await page.locator('#addDialog').waitFor();
    };
    const escape=async()=>{
      await page.locator('#addDialog').evaluate(dialog=>{
        window.closedDialog=new Promise(done=>dialog.addEventListener('close',()=>done(),{once:true}));
      });
      await page.keyboard.press('Escape');
      await page.evaluate(()=>window.closedDialog);
    };
    await choose(tenSeconds);
    await page.locator('#addConfirm').click();
    await page.waitForFunction(()=>document.querySelector('#videoSelect').options.length===1);
    // Hold the probe's metadata event until Escape has closed the dialog.
    await page.evaluate(()=>{
      const create=document.createElement.bind(document);
      document.createElement=(tag,...args)=>{
        const element=create(tag,...args);
        if(tag==='video'){
          document.createElement=create;
          element.addEventListener('loadedmetadata',event=>{
            event.stopImmediatePropagation();
            window.resumeProbe=()=>element.dispatchEvent(new Event('loadedmetadata'));
          },{once:true});
        }
        return element;
      };
    });
    await choose({...fiveSeconds,name:'another.mp4'});
    await page.waitForFunction(()=>window.resumeProbe!==undefined);
    assert.ok(await page.locator('#addConfirm').isDisabled());
    const answer=await page.locator('#addDialog').evaluate(dialog=>dialog.returnValue);
    await escape();
    await page.evaluate(()=>resumeProbe());
    assert.equal(answer,'','Each new dialog starts without an answer');
    await choose({...fiveSeconds,name:'another.mp4'});
    await page.locator('#addConfirm:enabled').waitFor();
    await escape();
    await page.reload();
    await page.locator('#videoSelect option').first().waitFor({state:'attached'});
    assert.equal(await page.locator('#videoSelect option').count(),1);
    assert.deepEqual(page.errors,[]);
    console.log('PASS Add video confirms once and Escape closes during and after detection');
  }finally{await context.close();}
}

const range={...agents,id:'range',startMs:3600000,endMs:5400000,text:'A range'};
const crowd=[mine,agents,range,{...mine,id:'near-range',startMs:3601000,text:'Near the range'},{...mine,id:'last',startMs:7199000,text:'Last'},{...agents,id:'end',startMs:7200000,text:'End'}];
await check('every marker can be clicked, also after Timeline changes size',crowd,async(page,context,width)=>{
  const markers=page.locator('.pin-author');
  const clickable=async when=>{
    const state=await markers.evaluateAll(nodes=>nodes.map(n=>{
      const box=n.getBoundingClientRect(),area=n.closest('#pins').getBoundingClientRect();
      return {hit:document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)===n,left:box.left,right:box.right,inside:box.left>=area.left-.1&&box.right<=area.right+.1};
    }));
    assert.equal(state.length,6);
    assert.ok(state.every(x=>x.hit&&x.inside),`${when}: ${JSON.stringify(state.map(x=>[x.hit,x.inside]))}`);
    assert.ok(state.slice(1).every((x,i)=>x.left>=state[i].right-.1),`${when}: letters of two authors do not overlap`);
    for(const [i,id] of ['agents','mine'].entries()){
      const box=await markers.nth(i).boundingBox();
      await page.mouse.click(box.x+box.width/2,box.y+box.height/2);
      await page.locator(`.comment.flash[data-id="${id}"]`).waitFor();
    }
    const bar=await page.locator('.pin.range').evaluate(pin=>{const area=pin.parentNode.getBoundingClientRect(),box=pin.getBoundingClientRect();return [(box.left-area.left)/area.width,(box.right-area.left)/area.width];});
    assert.ok(Math.abs(bar[0]-.5)<.005&&Math.abs(bar[1]-.75)<.005,`${when}: the range keeps its true start and end, ${bar}`);
  };
  await clickable('First size');
  if(process.env.FIX_SHOTS)await page.screenshot({path:`${process.env.FIX_SHOTS}/markers-${width}.png`});
  await page.setViewportSize({width:width===390?340:1000,height:844});
  // The observer answers on the next frames.
  await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
  await clickable('Narrower');
  await page.setViewportSize({width,height:844});
  await page.locator('#waveformToggle').click();
  await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
  await clickable('Without the waveform');
});

await check('dense markers keep their time and every comment can be chosen',[...Array(22)].map((_,i)=>({...(i%2?agents:mine),id:'dense'+i,startMs:i*1000,text:'Dense '+i,...(i===21?{status:'done',labels:['Music']}:{})})),async(page,context,width)=>{
  const group=page.getByRole('button',{name:'Choose comment at this time'});
  await group.waitFor();
  const boxes=await group.evaluate(n=>({marker:n.getBoundingClientRect().left,track:n.parentNode.getBoundingClientRect().left,width:n.parentNode.clientWidth}));
  assert.ok(boxes.marker-boxes.track<20,'Comments in the first 21 seconds stay at the start');
  for(let i=0;i<22;i++){
    if(width===390)await group.tap();else {await group.focus();await page.keyboard.press('Enter');}
    const choice=page.locator('#markerMenu button').nth(i);
    if(process.env.FIX_SHOTS&&i===0)await page.screenshot({path:`${process.env.FIX_SHOTS}/dense-${width}.png`});
    assert.ok((await choice.textContent()).endsWith(' · Dense '+i));
    if(width===390){await choice.tap();}else {await choice.focus();await page.keyboard.press('Enter');}
    await page.locator(`.comment.flash[data-id="dense${i}"]`).waitFor();
    assert.equal(await group.evaluate(n=>n===document.activeElement),true,'Choosing a comment keeps focus on its marker');
  }
  await page.locator('#labelFilter').selectOption('Music',{force:true});await group.click();await page.locator('#markerMenu button').first().click();
  assert.equal(await group.evaluate(n=>n===document.activeElement),true,'Choosing a comment outside the label filter keeps its current marker focused');
  if(width===1440){await page.locator('#fullscreen').click();await page.waitForFunction(()=>!!document.fullscreenElement);await group.click();await page.locator('#markerMenu button').first().click();await page.evaluate(()=>document.exitFullscreen());}
  await group.click();await page.keyboard.press('Escape');
  assert.equal(await group.evaluate(n=>n===document.activeElement),true);
});

await check('uniformly crowded markers leave every comment reachable',[...Array(200)].map((_,i)=>({...(i%2?agents:mine),id:'uniform'+i,startMs:i*7200000/200,text:'Uniform '+i})),async(page,context,width)=>{
  const pins=page.locator('#pins .pin');
  const layout=await pins.evaluateAll(nodes=>{
    const visible=nodes.filter(n=>!n.classList.contains('pin-group-member'));
    return {covered:visible.flatMap(n=>n.groupMembers?n.groupMembers.map(m=>m.reviewComment.id):[n.reviewComment.id]),hiddenCenters:visible.filter(n=>{const letter=n.querySelector('.pin-author'),b=letter.getBoundingClientRect();return document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)!==letter;}).length};
  });
  assert.equal(layout.hiddenCenters,0,'no visible marker center is covered by another marker');assert.equal(new Set(layout.covered).size,200,'all comments have a visible marker or chooser');
  for(const i of [0,100,199]){
    const id='uniform'+i,owner=await pins.evaluateAll((nodes,id)=>nodes.findIndex(n=>n.groupMembers?.some(m=>m.reviewComment.id===id)||!n.classList.contains('pin-group-member')&&n.reviewComment.id===id),id),pin=pins.nth(owner);assert.ok(owner>=0);
    const grouped=await pin.evaluate(n=>!!n.groupMembers);await pin.locator('.pin-author').click();
    if(grouped)await page.locator('#markerMenu button').filter({hasText:new RegExp('Uniform '+i+'$')}).click();
    await page.locator(`.comment.flash[data-id="${id}"]`).waitFor();
  }
});

await check('on one frame the reviewer comes first and a range keeps its true start',[{...agents,startMs:3600000},{...mine,startMs:3600010,endMs:5400000}],async page=>{
  const state=await page.locator('.pin').evaluateAll(pins=>pins.map(pin=>{
    const area=pin.parentNode.getBoundingClientRect(),letter=pin.querySelector('.pin-author'),box=letter.getBoundingClientRect();
    return {author:letter.textContent,left:box.left,right:box.right,start:(pin.getBoundingClientRect().left-area.left)/area.width};
  }));
  state.sort((a,b)=>a.left-b.left);
  assert.deepEqual(state.map(x=>x.author),['L','AI']);
  assert.ok(state[1].left>=state[0].right-.1,'The letters sit side by side');
  assert.ok(Math.abs(state[0].start-.5)<.005,`The range starts at ${state[0].start}`);
});

const resolved={...agents,status:'done',labels:['Music'],updatedAt:'2026-01-02T00:00:00Z',replies:[{id:'r1',author:'ai',text:'Fixed',createdAt:'2026-01-01T10:00:00Z'},{id:'r2',author:'you',text:'Thanks',createdAt:'2026-01-01T11:00:00Z'}]};
await check('Undo brings back an agent’s resolved comment as it was',[mine,resolved],async page=>{
  const saved=()=>page.evaluate(()=>new Promise((done,fail)=>{
    const open=indexedDB.open('video-review');open.onerror=()=>fail(open.error);
    open.onsuccess=()=>{const db=open.result,store=db.objectStoreNames[0],read=db.transaction(store).objectStore(store).get('state');read.onsuccess=()=>{db.close();done(read.result.comments.find(c=>c.text==='From the agent'));};};
  }));
  await page.locator('[data-filter=done]').click();
  const box=page.locator('.comment',{hasText:'From the agent'});
  await box.hover();await button(box,'Delete').click();await box.waitFor({state:'detached'});
  await page.locator('#toastAction').click();
  await box.locator('.reply p').nth(1).waitFor();
  assert.deepEqual(await saved(),resolved);
  assert.deepEqual(await box.locator('.reply p').allTextContents(),['Fixed','Thanks']);
  assert.equal(await box.locator('.comment-labels').innerText(),'Music');
  assert.equal(await page.locator('.pin[aria-label*="AI"].done').count(),1);
});

await check('closing the label editor shows what another tab changed',[{...mine,labels:['SFX']}],async(page,context)=>{
  const other=await open(context);await showComments(other);
  const here=card(page,'mine'),there=card(other,'mine');
  for(const [close,label] of [['Cancel','Music'],['Escape','Graphics'],['filter','Important']]){
    await openLabels(here);
    await openLabels(there);
    for(const on of await there.locator('[aria-pressed=true]').all())await on.click();
    await button(there,label).click();await button(there,'Save').click();
    await there.locator('.comment-labels').waitFor();
    await page.waitForTimeout(300); // Let queued saves and cross-tab notifications run before checking the resulting or deliberately unchanged state.
    assert.equal(await here.locator('.edit-row').count(),1,'The other tab does not close this editor');
    if(close==='Cancel')await button(here,'Cancel').click();
    else if(close==='Escape'){await here.locator('.label-options button').first().focus();await page.keyboard.press('Escape');}
    else await page.locator('[data-filter=open]').click();
    assert.equal(await here.locator('.comment-labels').innerText({timeout:500}),label,close+' shows the new labels at once');
  }
});

await check('labels picked in two tabs at once are both kept',[{...mine,labels:['SFX']}],async(page,context)=>{
  const other=await open(context);await showComments(other);
  const here=card(page,'mine'),there=card(other,'mine');
  await openLabels(here);await openLabels(there);
  await button(there,'Music').click();await button(there,'SFX').click();await button(there,'Save').click();
  await there.locator('.comment-labels',{hasText:'Music'}).waitFor();
  await button(here,'Graphics').click();await button(here,'Save').click();
  for(const box of [here,there]){
    await box.locator('.comment-labels',{hasText:'Graphics'}).waitFor();
    assert.equal(await box.locator('.comment-labels').innerText(),'Graphics · Music');
  }
});

// One tab holds the connection to the agents for all of them, so the first page closes before this one opens.
async function watched(page,context){
  await page.close();
  const agent={heard:[],ws:null,answers:new Map()};
  agent.tab=await open(context,ws=>{agent.ws=ws;
    ws.onMessage(text=>{const msg=JSON.parse(text);if(msg.type==='context')agent.heard.push(text);else if(msg.type==='op-result')agent.answers.get(msg.id)(msg);});
    ws.send(JSON.stringify({type:'status',connected:true,agents:[],waiting:true}));});
  await showComments(agent.tab);
  agent.send=(id,cmd)=>new Promise(done=>{agent.answers.set(id,done);agent.ws.send(JSON.stringify({type:'op',op:{id,cmd}}));});
  return agent;
}

await check('Undo keeps an agent’s reply this tab had not heard of yet',[mine],async(page,context)=>{
  const agent=await watched(page,context);
  const other=await open(context,()=>{throw Error('A second tab must not connect');},{deaf:true});await showComments(other);
  const reply={action:'reply',id:'mine',author:'ai',text:'Fixed in the new cut',status:'done'};
  const first=await agent.send('op1',reply);assert.equal(first.ok,true);
  assert.equal(await card(other,'mine').locator('.reply').count(),0,'The other tab has not heard of the reply');
  const box=card(other,'mine');
  await box.hover();await button(box,'Delete').click();await box.waitFor({state:'detached'});
  await other.locator('#toastAction').click();
  await other.waitForTimeout(300);await other.reload();await showComments(other); // Let queued saves and cross-tab notifications run before checking the resulting or deliberately unchanged state.
  await other.locator('[data-filter=done]').click();
  await box.waitFor();assert.deepEqual(await box.locator('.reply p').allTextContents(),['Fixed in the new cut']);
  // The tab that holds the connection did not hear of the Undo either: the next change there keeps everything too.
  assert.deepEqual(await agent.send('op1',reply),first,'delivered twice, applied once');
  assert.equal((await agent.send('op2',{...reply,text:'Second'})).ok,true);
  await other.reload();await showComments(other);await other.locator('[data-filter=done]').click();
  await box.waitFor();assert.deepEqual(await box.locator('.reply p').allTextContents(),['Fixed in the new cut','Second']);
});

await check('labels saved in two tabs before either hears of the other are both kept',[mine],async(page,context)=>{
  const tabs=[await open(context,undefined,{deaf:true}),await open(context,undefined,{deaf:true})];
  const boxes=tabs.map(tab=>card(tab,'mine'));
  for(const [i,label] of ['Music','SFX'].entries()){await showComments(tabs[i]);await openLabels(boxes[i]);await button(boxes[i],label).click();}
  await Promise.all(boxes.map(box=>button(box,'Save').evaluate(save=>save.click())));
  for(const box of boxes)await box.locator('.comment-labels').waitFor();
  await tabs[0].reload();await showComments(tabs[0]);
  assert.equal(await boxes[0].locator('.comment-labels').innerText(),'Music · SFX');
});

const words=[0,1,2,3].map(i=>({id:'W'+i,text:'word'+i,startMs:i*1000+50,endMs:i*1000+900}));
const tenSecondReview={videos:[{...video,durationMs:10000,fileName:'cut.mp4',keepRanges:[[0,300]]}],transcripts:{v:{words,cuts:[],revision:'synthetic'}}};
await check('ordinary file input opens an existing review and adds a new video',[mine],async(page,context,width)=>{
  if(width===390)await page.locator('.panel[data-on] [data-tab=video]').tap();
  const choose=async selector=>{const [picker]=await Promise.all([page.waitForEvent('filechooser'),page.locator(selector).click()]);await picker.setFiles(tenSeconds);};
  await choose('#gateBtn');await page.waitForFunction(()=>document.querySelector('#video').readyState>=1||document.querySelector('#toast').classList.contains('error'));
  assert.equal(await page.locator('#video').evaluate(v=>Math.round(v.duration)),10,'ordinary file input opens the existing review copy');
  // If the player gets an older render, choose the matching file again.
  await page.locator('#video').evaluate((player,bytes)=>{
    player.src=URL.createObjectURL(new Blob([new Uint8Array(bytes)],{type:'video/mp4'}));
  },[...fiveSeconds.buffer]);
  await page.getByRole('button',{name:'Choose updated video…'}).waitFor();
  await choose('#gateBtn');
  await page.waitForFunction(()=>document.querySelector('#video').duration===10&&document.querySelector('#gate').hidden);
  const previousUrl=await page.locator('#video').getAttribute('src');
  await page.locator('#libraryBtn').click();await choose('#libraryAdd');await page.waitForFunction(()=>!document.querySelector('#addConfirm').disabled);await page.locator('#addConfirm').click();
  await page.waitForFunction(()=>document.querySelector('#videoSelect').options.length===2||document.querySelector('#toast').classList.contains('error'));
  assert.equal(await page.locator('#videoSelect option').count(),2,'ordinary file input also adds a new video');await page.waitForFunction(previous=>!!document.querySelector('#video').getAttribute('src')&&document.querySelector('#video').getAttribute('src')!==previous&&document.querySelector('#video').readyState>=1,previousUrl);
},tenSecondReview);

for(const where of ['the tab the agent uses','another tab'])await check(`a prompt open in ${where} takes the file of the agent’s new cut, not the old one`,[mine],async(page,context,width)=>{
  const agent=await watched(page,context),other=await open(context,()=>{throw Error('A second tab must not connect');});
  const [tab,follower]=where==='another tab'?[other,agent.tab]:[agent.tab,other];
  const show=(page,name)=>width===390?page.locator(`.panel[data-on] [data-tab=${name}]`).tap():null;
  const choose=async file=>{const [chooser]=await Promise.all([tab.waitForEvent('filechooser'),tab.locator('#gateBtn').click()]);await chooser.setFiles(file);};
  const plays=page=>page.waitForFunction(()=>{const v=document.querySelector('#video');return v.readyState>=1&&Math.round(v.duration)===5;});
  const cut=length=>tab.locator('#cutPreviewStatus',{hasText:`Preview cut · ${length} · 0.9 s removed`}).waitFor();
  await show(tab,'text');await tab.locator('.transcript-word').last().click();await tab.locator('.bar-delete').click();await cut('0:09.100');
  await show(tab,'video');await tab.locator('#gateBtn').waitFor();
  assert.equal((await agent.send('op1',{action:'open-video',videoId:'v',render:{durationMs:5000,keepRanges:[[0,150]]}})).ok,true);
  await tab.waitForFunction(()=>document.querySelector('#seek').max==='5');
  await choose(tenSeconds);
  await tab.locator('#toast.show.error',{hasText:'That file is a different cut'}).waitFor();
  assert.equal(await tab.locator('#video').getAttribute('src'),null,'The old cut does not play');
  await choose(fiveSeconds);await plays(tab);
  assert.equal(await tab.locator('#gate').isVisible(),false);
  await plays(follower);
  await tab.locator('#play').click();await tab.waitForFunction(()=>document.querySelector('#video').played.length);
  // Preview cuts belong to their version. The new render gets its own words and explicit preview cut.
  await show(tab,'text');await tab.locator('.transcript-empty').waitFor();
  assert.equal((await agent.send('op2',{action:'set-transcript',videoId:'v',transcript:{words:words.map((w,i)=>({...w,id:'new'+i})),cuts:[],draftEdits:[{id:'new-cut',startMs:3000,endMs:3900,wordIds:['new3'],quote:'word3',kind:'words'}]}})).ok,true);
  await cut('0:04.100');
  const waveform=tab.locator('#waveformCanvas');
  if(!await waveform.isVisible())await tab.locator('#waveformToggle').click();
  assert.equal(await waveform.getAttribute('aria-valuemax'),'5');
  await waveform.click();
  await tab.waitForFunction(()=>Math.abs(document.querySelector('#video').currentTime-2.5)<.1);
  const [download]=await Promise.all([tab.waitForEvent('download'),tab.locator('#exportTranscriptCut').click()]);
  assert.deepEqual(JSON.parse(await readFile(await download.path(),'utf8')).keepRanges,[[0,90],[117,150]]);
},tenSecondReview);

for(const [what,at,endMs] of [['comes back with its words',1,3900],['waits for the next words when its own are gone',3,9000]])await check(`a half-typed note in the transcript ${what} when the agent makes the video shorter`,[mine],async(page,context,width)=>{
  const agent=await watched(page,context),{tab}=agent,note=tab.locator('#transcriptNote'),word=i=>tab.locator('.transcript-word').nth(i);
  if(width===390)await tab.locator('.panel[data-on] [data-tab=text]').tap();
  await word(at).click();await note.fill('Half typed');
  assert.equal((await agent.send('op1',{action:'open-video',videoId:'v',render:{durationMs:5000,keepRanges:[[0,150]]}})).ok,true);
  await tab.waitForFunction(()=>document.querySelector('#seek').max==='5');
  // A new version has no inherited transcript. Its note waits until its own words arrive and are selected.
  await tab.locator('.transcript-empty').waitFor();
  assert.equal((await agent.send('op2',{action:'set-transcript',videoId:'v',transcript:{words:endMs>5000?words.slice(0,2):words,cuts:[]}})).ok,true);
  await word(1).waitFor();await word(endMs>5000?0:1).click();
  assert.equal(await note.isVisible(),true,'The note is still open');
  assert.equal(await note.inputValue(),'Half typed');
  assert.deepEqual(await tab.locator('.transcript-word.selected').allTextContents(),[endMs>5000?'word0':'word1']);
},{...tenSecondReview,transcripts:{v:{words:words.map((w,i)=>i===3?{...w,startMs:endMs-850,endMs}:w),cuts:[],revision:'synthetic'}}});

// The agent's new words: other words under new ids, or other words under the old ids.
for(const [what,fresh] of [['new ids',(w,i)=>({...w,id:'N'+i,text:'other'+i})],['the old ids',(w,i)=>({...w,text:'other'+i})]])await check(`a half-typed note never moves to other words at the same time, with ${what}`,[mine],async(page,context,width)=>{
  const agent=await watched(page,context),{tab}=agent,note=tab.locator('#transcriptNote'),word=i=>tab.locator('.transcript-word').nth(i);
  const show=async name=>{if(width===390)await tab.locator(`.panel[data-on] [data-tab=${name}]`).tap();};
  await show('video');const picker=tab.waitForEvent('filechooser');await tab.locator('#gateBtn').click();await(await picker).setFiles(tenSeconds);await tab.waitForFunction(()=>document.querySelector('#video').readyState>=2);
  await show('text');await word(3).click();await note.fill('Half typed');await playVideo(tab);
  assert.equal((await agent.send('op1',{action:'set-transcript',videoId:'v',transcript:{words:words.map(fresh),cuts:[]}})).ok,true);
  await tab.locator('.transcript-word',{hasText:'other3'}).waitFor();
  assert.equal(await tab.locator('.transcript-word.selected').count(),0,'No other words are selected');
  await tab.keyboard.press('Enter');await tab.waitForTimeout(300); // Let queued saves and cross-tab notifications run before checking the resulting or deliberately unchanged state.
  assert.doesNotMatch(agent.heard.at(-1),/Half typed/);
  // Reading an existing comment in between leaves the note waiting.
  await show('comments');await card(tab,'mine').locator('.ts').click();
  await show('text');await tab.locator('.transcript-word.selected',{hasText:'other1'}).waitFor();
  assert.equal(await note.inputValue(),'Mine');
  await word(2).click();
  assert.equal(await note.inputValue(),'Half typed');
},tenSecondReview);

await check('an opened comment stays open in the transcript when the agent sends the words again',[mine],async(page,context,width)=>{
  const agent=await watched(page,context),{tab}=agent,note=tab.locator('#transcriptNote');
  await card(tab,'mine').locator('.ts').click();
  if(width===390)await tab.locator('.panel[data-on] [data-tab=text]').tap();
  await note.fill('Mine, longer');
  assert.equal((await agent.send('op1',{action:'set-transcript',videoId:'v',transcript:{words:[...words,{id:'W4',text:'word4',startMs:4050,endMs:4900}],cuts:[]}})).ok,true);
  await tab.locator('.transcript-word',{hasText:'word4'}).waitFor();
  await note.press('End');await note.pressSequentially(' still');await tab.waitForTimeout(1500); // Let queued saves and cross-tab notifications run before checking the resulting or deliberately unchanged state.
  const {comments}=JSON.parse(agent.heard.at(-1)).state;
  assert.deepEqual(comments.map(c=>c.text),['Mine, longer still']);
},tenSecondReview);

// The local app finds a replaced file, a new length or new words by itself (it looks every 4 seconds).
async function local(name,run,{said=words,original}={}){if(process.env.COMMENT_FIXES_FILTER&&!name.includes(process.env.COMMENT_FIXES_FILTER))return;for(const width of [1440,390]){
  const data=await mkdtemp(join(temp,'local-')),port=process.env.COMMENT_FIXES_PORT||'8892',file=join(data,'cut.mp4'),base=`http://127.0.0.1:${port}`;
  const put=async(path,content)=>{await writeFile(path+'.new',content);await rename(path+'.new',path);};
  const save=(name,value)=>put(join(data,name),JSON.stringify(value));
  const replace=async({media,durationMs=10000,words,original,keepRanges})=>{
    if(words)await save('transcripts/v.json',{...tenSecondReview.transcripts.v,words,...(original?{original}:{}),...(keepRanges?{keepRanges,fps:30}:{})});
    if(media)await put(file,media.buffer);
    await save('manifest.json',[{...video,durationMs,path:file,...(keepRanges?{keepRanges}:{})}]);
  };
  await mkdir(join(data,'transcripts'));await save('comments.json',{comments:[mine]});await replace({media:tenSeconds,words:said,original});
  const server=spawn(PYTHON,['server.py','--port',port,'--data-dir',data],{windowsHide:true,stdio:'ignore'});
  let stopped=false;
  const gone=new Promise(done=>{const end=()=>{stopped=true;done();};server.once('exit',end);server.once('error',end);});
  let context;
  try{
    await waitForApp(base,{tries:100,stopped:()=>stopped,what:`The local app with ${PYTHON} on port ${port}`});
    context=await browser.newContext({viewport:{width,height:844},hasTouch:width===390,isMobile:width===390});
    const page=await context.newPage();page.setDefaultTimeout(10000);await page.goto(base);
    await page.waitForFunction(()=>document.querySelector('#video').readyState>=2);
    if(width===390)await page.locator('.panel[data-on] [data-tab=text]').tap();
    await page.locator('.transcript-word').first().waitFor();
    // Keeps the requests of one kind waiting: `asked` is there when the first one is sent, `go` lets them through.
    const hold=async(method,path,{response=false}={})=>{
      let asked,go;const gate=new Promise(done=>go=done);
      const first=new Promise((done,fail)=>{const late=setTimeout(()=>fail(Error(`No ${method} ${path} within 10 seconds`)),10000);asked=()=>{clearTimeout(late);done();};});first.catch(()=>{}); // Prevent an unhandled timeout before the test awaits this same rejecting promise.
      await page.route('**'+path,async route=>{if(route.request().method()!==method)return route.fallback();if(response){const saved=await route.fetch();asked();await gate;return route.fulfill({response:saved});}asked();await gate;await route.continue();});
      return {asked:first,go};
    };
    const savedComments=async()=>JSON.parse(await readFile(join(data,'comments.json'),'utf8')).comments.filter(c=>c.id!=='mine');
    await run({page,replace,hold,note:page.locator('#transcriptNote'),word:i=>page.locator('.transcript-word').nth(i),
      selected:()=>page.locator('.transcript-word.selected').allTextContents(),
      savedComments,saved:async()=>(await savedComments()).map(c=>c.text)});
    console.log(`PASS ${name} at ${width}`);
  }catch(error){failed++;console.log(`FAIL ${name} at ${width}: ${error.message.split('\n').slice(0,18).join(' ')}`);}
  finally{await context?.close();server.kill();await gone;}
}}

await local('a half-typed note stays when a new render replaces the video that plays',async({page,replace,note,word,selected})=>{
  const before=await page.locator('#video').getAttribute('src');
  await word(1).click();await note.fill('Half typed');await playVideo(page);
  await replace({media:fiveSeconds,durationMs:5000});
  await page.waitForFunction(old=>document.querySelector('#video').getAttribute('src')!==old&&document.querySelector('#video').readyState>=2&&document.querySelector('#seek').max==='5',before);
  await page.waitForTimeout(500); // Let queued saves and cross-tab notifications run before checking the resulting or deliberately unchanged state.
  assert.equal(await note.isVisible(),true,'The note is still open');
  assert.equal(await note.inputValue(),'Half typed');
  assert.deepEqual(await selected(),['word1']);
});

await local('Enter sends nothing while a render without those words loads, and the note waits',async({page,replace,hold,note,word,selected,saved})=>{
  await word(3).click();await note.fill('Half typed');
  await playVideo(page);
  const load=await hold('GET','/api/transcript/v');
  await replace({media:fiveSeconds,durationMs:5000,words:words.slice(0,2)});
  await load.asked;await note.press('Enter');await page.waitForTimeout(400); // Let queued saves and cross-tab notifications run before checking the resulting or deliberately unchanged state.
  assert.deepEqual(await saved(),[],'Nothing is sent on words that may be gone');
  load.go();await page.waitForFunction(()=>document.querySelectorAll('.transcript-word').length===2);
  await page.waitForTimeout(400); // Let queued saves and cross-tab notifications run before checking the resulting or deliberately unchanged state.
  assert.deepEqual(await saved(),[]);assert.deepEqual(await selected(),[]);await page.keyboard.press('Enter');await page.waitForTimeout(350); // Give an accidental late save time to reach the server before checking that nothing was sent.
  assert.deepEqual(await saved(),[]);
  await word(0).click();assert.equal(await note.inputValue(),'Half typed');
});

await local('Enter, Delete and the Delete button say to wait while a render with the same words loads',async({page,replace,hold,note,word,selected,saved})=>{
  const status=page.locator('#barStatus'),said=async()=>{const text=await status.innerText();await status.evaluate(n=>{n.textContent='';});return text;};
  await word(1).click();await note.fill('On word1');
  const load=await hold('GET','/api/transcript/v');
  await replace({media:fiveSeconds,durationMs:5000});await load.asked;
  for(const act of [()=>note.press('Enter'),()=>page.locator('.bar-delete').click(),async()=>{await word(1).focus();await page.keyboard.press('Delete');}]){
    await act();await page.waitForTimeout(200);assert.equal(await said(),'New words are loading. Try again in a moment.'); // Let queued saves and cross-tab notifications run before checking the resulting or deliberately unchanged state.
  }
  load.go();await page.waitForTimeout(600); // Let queued saves and cross-tab notifications run before checking the resulting or deliberately unchanged state.
  assert.deepEqual(await saved(),[],'Nothing goes out by itself');
  assert.deepEqual(await selected(),['word1']);assert.equal(await note.inputValue(),'On word1');assert.equal(await status.innerText(),'');
  await note.press('Enter');await page.waitForFunction(()=>document.querySelector('#transcriptNote').value==='');
  assert.deepEqual(await saved(),['On word1']);
});

// A cut refused because the words changed elsewhere loads the newer words; Enter in that moment must not send on them.
await local('Enter after a refused cut never sends the note on the words that came instead',async({page,replace,hold,note,word,saved})=>{
  await word(1).click();
  await page.route('**/api/**',async route=>route.request().method()==='GET'?route.fallback():(await replace({words:words.map(w=>({...w,text:'other'+w.id}))}),await route.continue()),{times:1});
  const load=await hold('GET','/api/transcript/v');
  await word(1).focus();await page.keyboard.press('Delete');await load.asked;
  await note.fill('About word1');await note.press('Enter');await page.waitForTimeout(200); // Let queued saves and cross-tab notifications run before checking the resulting or deliberately unchanged state.
  load.go();await page.locator('.transcript-word',{hasText:'otherW1'}).waitFor();await page.waitForTimeout(400); // Let queued saves and cross-tab notifications run before checking the resulting or deliberately unchanged state.
  assert.deepEqual((await saved()).filter(text=>/About word1/.test(text)),[]);
});

await local('a note that is being sent when a new render comes is not offered again',async({page,replace,hold,note,word,saved})=>{
  await word(1).click();await note.fill('Sent already');
  const send=await hold('POST','/api/comments',{response:true});
  await note.press('Enter');await send.asked;await note.press('End');await note.pressSequentially(' and more');
  const loaded=page.waitForResponse(r=>r.url().endsWith('/api/transcript/v'));
  await replace({media:fiveSeconds,durationMs:5000});await loaded;await page.waitForTimeout(400); // Let queued saves and cross-tab notifications run before checking the resulting or deliberately unchanged state.
  send.go();await page.waitForFunction(()=>document.querySelector('#transcriptNote').value==='and more');
  await page.waitForTimeout(600); // Let queued saves and cross-tab notifications run before checking the resulting or deliberately unchanged state.
  assert.equal(await note.inputValue(),'and more','Only the letters typed after Enter are left');
  assert.deepEqual(await saved(),['Sent already']);
});

await local('a note that is being sent when the new words fail to load is not offered again',async({page,replace,hold,note,word,saved})=>{
  await word(1).click();await note.fill('Sent already');
  const send=await hold('POST','/api/comments',{response:true});
  await note.press('Enter');await send.asked;await note.press('End');await note.pressSequentially(' and more');
  await page.route('**/api/transcript/v',route=>route.fulfill({status:500,contentType:'application/json',body:'{"error":"No words"}'}));
  const refused=page.waitForResponse(r=>r.url().endsWith('/api/transcript/v')&&r.status()===500);
  await replace({media:fiveSeconds,durationMs:5000});await refused;await page.waitForTimeout(300); // Let queued saves and cross-tab notifications run before checking the resulting or deliberately unchanged state.
  send.go();await page.locator('.transcript-empty').waitFor();
  await page.unroute('**/api/transcript/v');await replace({media:tenSeconds});await word(2).waitFor();await page.waitForTimeout(300);await word(2).click(); // Let queued saves and cross-tab notifications run before checking the resulting or deliberately unchanged state.
  assert.equal(await note.inputValue(),'and more','Only the letters typed after Enter are left');
  assert.deepEqual(await saved(),['Sent already']);
});

await local('an unsent request refused after a render keeps its whole draft',async({page,replace,hold,note,word,saved})=>{
  await word(1).click();await note.fill('Unsent thought');const send=await hold('POST','/api/comments');
  await note.press('Enter');await send.asked;const loaded=page.waitForResponse(r=>r.url().endsWith('/api/transcript/v'));
  await replace({media:fiveSeconds,durationMs:5000});await loaded;
  const refused=page.waitForResponse(r=>r.url().endsWith('/api/comments')&&r.request().method()==='POST'&&r.status()===400);send.go();await refused;
  await page.waitForTimeout(300); // Let the refused save finish before checking that its entire unsent draft remains.
  assert.deepEqual(await saved(),[]);assert.equal(await note.inputValue(),'Unsent thought');
});

for(const replaceFile of [false,true])await local('the same words map to different source footage without carrying the old selection'+(replaceFile?' with a new file':' without a new file'),async({page,replace,note,word,selected,saved})=>{
  await word(1).click();await note.fill('Half typed mapping');
  const loaded=page.waitForResponse(r=>r.url().endsWith('/api/transcript/v'));
  await replace({words,keepRanges:[[300,600]],...(replaceFile?{media:tenSeconds}:{})});await loaded;
  await page.waitForTimeout(300); // Let the metadata-triggered reload settle before checking that the old selection was discarded.
  assert.deepEqual(await selected(),[]);await page.keyboard.press('Enter');await page.waitForTimeout(350); // Give an accidental late save time to reach the server before checking that nothing was sent.
  assert.deepEqual(await saved(),[]);
  await word(1).click();assert.equal(await note.inputValue(),'Half typed mapping');
});

const taken=(from,clipId)=>words.map((w,i)=>({...w,sourceStartMs:from+i*1000,sourceEndMs:from+i*1000+850,clipId}));
const recorded=from=>({durationMs:600000,label:'Original',words:words.map(w=>({...w,startMs:w.startMs+from,endMs:w.endMs+from}))});
for(const [what,later,first] of [['another moment',{words:taken(60000,'A')},{said:taken(0,'A')}],['another clip',{words:taken(0,'B')},{said:taken(0,'A')}],
  ['another moment of the original',{words,original:recorded(60000)},{original:recorded(0)}]])await local(`a half-typed note does not move to the same word recorded at ${what}`,async({page,replace,note,word,selected,saved})=>{
  await word(1).click();await note.fill('Half typed');
  const loaded=page.waitForResponse(r=>r.url().endsWith('/api/transcript/v'));
  await replace({media:tenSeconds,...later});await loaded;await page.waitForTimeout(400); // Let queued saves and cross-tab notifications run before checking the resulting or deliberately unchanged state.
  assert.deepEqual(await selected(),[]);await page.keyboard.press('Enter');await page.waitForTimeout(300);assert.deepEqual(await saved(),[]); // Let queued saves and cross-tab notifications run before checking the resulting or deliberately unchanged state.
  await word(2).click();assert.equal(await note.inputValue(),'Half typed');
},first);

await local('a cut set to exact times stays when the same words come again',async({page,replace,note,word,selected,savedComments})=>{
  const start=page.locator('#waveformIn'),end=page.locator('#waveformOut'),span=async()=>[await start.inputValue(),await end.inputValue()].map(Number);
  if(await page.locator('#waveformToggle').getAttribute('aria-pressed')==='false')await page.locator('#waveformToggle').click();
  await word(1).click();await note.fill('Half typed');
  await start.fill('1.3');await start.press('Tab');await end.fill('1.6');await end.press('Tab');
  assert.deepEqual(await span(),[1.3,1.6]);
  const loaded=page.waitForResponse(r=>r.url().endsWith('/api/transcript/v'));
  await replace({media:tenSeconds});await loaded;await page.waitForTimeout(600); // Let queued saves and cross-tab notifications run before checking the resulting or deliberately unchanged state.
  assert.deepEqual(await selected(),['word1']);assert.equal(await note.inputValue(),'Half typed');
  assert.deepEqual(await span(),[1.3,1.6]);
  await note.press('Enter');await page.waitForFunction(()=>document.querySelector('#transcriptNote').value==='');
  const saved=await savedComments();assert.equal(saved.length,1);assert.deepEqual([saved[0].startMs,saved[0].endMs],[1300,1600]);
});

await check('a deleted comment shows nowhere: not in the list, a backup or what an agent gets',[mine,{...agents,text:'Gone for good'}],async(page,context)=>{
  const agent=await watched(page,context),tab=agent.tab,box=card(tab,'agents');
  await box.waitFor();await tab.waitForTimeout(400); // Let queued saves and cross-tab notifications run before checking the resulting or deliberately unchanged state.
  assert.match(agent.heard.at(-1),/Gone for good/);
  await box.hover();await button(box,'Delete').click();await box.waitFor({state:'detached'});
  await tab.waitForTimeout(500); // Let queued saves and cross-tab notifications run before checking the resulting or deliberately unchanged state.
  assert.doesNotMatch(agent.heard.at(-1),/Gone for good/);
  assert.equal(JSON.parse(agent.heard.at(-1)).state.deleted,undefined);
  const answer=JSON.stringify(await agent.send('op1',{action:'reply',id:'agents',author:'ai',text:'Still there?'}));
  assert.match(answer,/"ok":false/);assert.doesNotMatch(answer,/Gone for good/);
  await tab.reload();await showComments(tab);await card(tab,'mine').waitFor();
  for(const filter of ['done','open']){await tab.locator(`[data-filter=${filter}]`).click();assert.doesNotMatch(await tab.locator('body').textContent(),/Gone for good/);}
  await tab.locator('#moreBtn').click();
  const download=tab.waitForEvent('download');await tab.locator('#backupBtn').click();
  const backup=await readFile(await (await download).path(),'utf8');
  assert.match(backup,/"Mine"/);assert.doesNotMatch(backup,/Gone for good/);assert.equal(JSON.parse(backup).deleted,undefined);
});

await check('a watching agent hears about labels changed in another tab',[mine],async(page,context)=>{
  // One tab holds the connection to the agents for all of them: the first one here.
  await page.close();
  const heard=[];
  const relay=ws=>{ws.onMessage(text=>{const msg=JSON.parse(text);if(msg.type==='context')heard.push(msg.state.comments[0]);});ws.send(JSON.stringify({type:'status',connected:true,agents:[],waiting:true}));};
  const connected=await open(context,relay);await showComments(connected);
  const other=await open(context,()=>{throw Error('A second tab must not connect');});await showComments(other);
  await connected.waitForTimeout(400); // Let queued saves and cross-tab notifications run before checking the resulting or deliberately unchanged state.
  assert.ok(heard.length&&!heard.at(-1).labels,'The agent starts with the comment without labels');
  const box=card(other,'mine');
  await openLabels(box);await button(box,'Music').click();await button(box,'Save').click();
  await box.locator('.comment-labels').waitFor();
  await connected.waitForTimeout(500); // Let queued saves and cross-tab notifications run before checking the resulting or deliberately unchanged state.
  assert.deepEqual(heard.at(-1).labels,['Music']);
  assert.ok(heard.at(-1).labelsEditedAt,'The change is dated, so a waiting agent is called');
});

await check('a malformed backup changes nothing',[{...mine,labels:['Music']}],async page=>{
  const other={...video,id:'w',label:'Other'};
  const broken={...mine,id:'broken',videoId:'w',labels:'Music'};
  for(const bad of [{videos:[other],comments:[broken]},{videos:[],comments:[],archivedVideos:[{video:other,comments:[broken]}]}]){
    await load(page,bad);
    await page.locator('#toast.show.error').waitFor();
    assert.equal(await page.locator('#toastText').innerText(),'Choose labels from the list');
    await page.reload();await showComments(page);
    assert.equal(await card(page,'mine').locator('.comment-labels').innerText(),'Music');
    assert.equal(await page.locator('#videoSelect option').count(),1);
  }
  // Comments from before labels existed stay welcome, also when the field is there but empty.
  await load(page,{videos:[],comments:[{...mine,id:'older',text:'Older'},{...mine,id:'empty',text:'Empty',labels:null}]});
  await card(page,'older').waitFor();await card(page,'empty').waitFor();
  // Their markers work while another label is the filter.
  await page.locator('#labelFilter').selectOption('Music',{force:true});await card(page,'empty').waitFor({state:'detached'});
  await page.locator('.pin').evaluateAll(pins=>pins.at(-1).click());
  await page.locator('.comment.flash[data-id="empty"]').waitFor();
  assert.equal(await page.locator('#labelFilter').inputValue(),'');
});

await check('a marker in a crowd at the end works with the keyboard and a press, with its focus line on the letter',[...Array(6)].map((_,i)=>({...(i%2?agents:mine),id:'c'+i,startMs:7200000-(6-i)*2000,endMs:i===5?7199900:null,text:'Number '+i})),async(page,context,width)=>{
  const pins=page.locator('.pin');
  for(let i=0;i<6;i++){
    await pins.nth(i).focus();await page.keyboard.press('Enter');
    const opened=page.locator('.comment.flash');
    await opened.waitFor();assert.equal(await opened.getAttribute('data-id'),'c'+i);await opened.waitFor({state:'detached'});
    const box=await pins.nth(i).locator('.pin-author').boundingBox(),at=[box.x+box.width/2,box.y+box.height/2];
    if(width===390)await page.touchscreen.tap(...at);else await page.mouse.click(...at);
    await opened.waitFor();assert.equal(await opened.getAttribute('data-id'),'c'+i);await opened.waitFor({state:'detached'});
  }
  await page.locator('body').press('Tab');
  const letter=page.locator('.pin.range .pin-author');
  await page.locator('.pin.range').focus();
  assert.equal(await letter.evaluate(n=>getComputedStyle(n).outlineStyle),'solid');
  assert.equal(await page.locator('.pin.range').evaluate(n=>getComputedStyle(n).outlineColor),'rgba(0, 0, 0, 0)','Only the letters show where the keyboard is');
  if(process.env.FIX_SHOTS)await page.screenshot({path:`${process.env.FIX_SHOTS}/range-focus-${width}.png`});
});

await check('a range whose letters had to move shows the focus line on the letters only',[{...mine,startMs:3600000,endMs:5400000},{...agents,startMs:3600500},{...mine,id:'third',startMs:3601000}],async page=>{
  const pin=page.locator('.pin.range');
  await page.locator('body').press('Tab');await pin.focus();
  const look=await pin.evaluate(n=>{const letter=n.querySelector('.pin-author');return {moved:Math.abs(letter.getBoundingClientRect().left-n.getBoundingClientRect().left),bar:getComputedStyle(n).outlineColor,letter:getComputedStyle(letter).outlineStyle};});
  assert.ok(look.moved>5,`The letters moved ${look.moved}px`);
  assert.deepEqual([look.bar,look.letter],['rgba(0, 0, 0, 0)','solid']);
});

await check('the keyboard keeps its place when the label editor closes',[{...mine,labels:['Music']},{...agents,labels:['Music']}],async page=>{
  const box=card(page,'mine');
  const start=async()=>{await press(page,box,'Labels');await box.locator('.edit-row').waitFor();};
  await start();await press(page,box,'Cancel');
  assert.equal(await focused(page),'mine Labels','After Cancel');
  await start();await page.keyboard.press('Escape');
  assert.equal(await focused(page),'mine Labels','After Escape');
  await start();await press(page,box,'SFX');await press(page,box,'Save');
  await box.locator('.comment-labels').waitFor();
  assert.equal(await focused(page),'mine Labels','After Save');
  await page.locator('#labelFilter').selectOption('Music',{force:true});
  await start();await press(page,box,'Music');await press(page,box,'Save');
  await box.waitFor({state:'detached'});
  assert.equal(await focused(page),'labelFilter','The comment left the list');
});

await check('Save and Cancel are easy to tap and fit a narrow panel',[mine],async(page,context,width)=>{
  const box=card(page,'mine');await openLabels(box);
  const sizes=()=>box.locator('.edit-row button').evaluateAll(nodes=>nodes.map(n=>{const r=n.getBoundingClientRect();return [r.width,r.height];}));
  if(width===1440){assert.ok((await sizes()).every(([,height])=>height<44),'A mouse keeps the small buttons');return;}
  assert.ok((await sizes()).every(([w,h])=>w>=44&&h>=44),JSON.stringify(await sizes()));
  if(process.env.FIX_SHOTS)await page.screenshot({path:`${process.env.FIX_SHOTS}/labels-touch.png`});
  await box.locator('.edit-row').evaluate(row=>{row.parentNode.style.maxInlineSize='90px';});
  assert.ok(await box.locator('.edit-row').evaluate(row=>row.scrollWidth<=row.clientWidth&&row.children[0].getBoundingClientRect().bottom<=row.children[1].getBoundingClientRect().top),'The buttons wrap when there is no room beside each other');
});

await browser.close();await rm(temp,{recursive:true,force:true});
process.exitCode=failed?1:0;
