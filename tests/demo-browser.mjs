// Tries the demo the way Lex does, hosted and on his computer, at desktop and phone size.
// It uses a new empty library, never a real review. Run: node tests/demo-browser.mjs
// DEMO_SHOTS=<folder> saves a picture of each step.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,mkdir,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {chromium} from 'playwright';
import {DEMO} from '../web/demo-data.js';
import {PYTHON} from './python.mjs';
import {waitForApp} from './local-app.mjs';

const root=resolve('.'),temp=await mkdtemp(join(tmpdir(),'video-demo-')),port=Number(process.env.DEMO_PORT||8897),base=`http://127.0.0.1:${port}`,shots=process.env.DEMO_SHOTS;
await writeFile(join(temp,'manifest.json'),'[]');await writeFile(join(temp,'comments.json'),JSON.stringify({comments:[]}));await mkdir(join(temp,'transcripts'));
if(shots)await mkdir(shots,{recursive:true});
const open=DEMO.comments.filter(c=>!c.replies?.some(r=>r.status==='done')),done=DEMO.comments.length-open.length;
const server=spawn(PYTHON,[join(root,'server.py'),'--port',String(port),'--data-dir',temp],{cwd:root,windowsHide:true,stdio:'ignore'});
let browser;
try{
  await waitForApp(base,{tries:60});
  browser=await chromium.launch();
  for(const mode of ['browser','local'])for(const width of [1440,390]){
    const phone=width===390,context=await browser.newContext({viewport:{width,height:844},hasTouch:phone,isMobile:phone}),page=await context.newPage();
    page.setDefaultTimeout(8000);
    await page.addInitScript(()=>{window.demoDecodes=0;const decode=OfflineAudioContext.prototype.decodeAudioData;OfflineAudioContext.prototype.decodeAudioData=function(...args){window.demoDecodes++;return decode.apply(this,args);};});
    const errors=[],asked=[],sockets=[];
    page.on('pageerror',error=>errors.push(error.message));
    page.on('request',request=>asked.push(new URL(request.url()).pathname));
    page.on('websocket',socket=>sockets.push(socket.url()));
    if(mode==='browser')await page.route('**/api/local',route=>route.fulfill({json:{local:false}}));
    await page.routeWebSocket('**/api/tab/**',()=>{sockets.push('relay');});
    const shot=async name=>{if(shots)await page.screenshot({path:join(shots,`${mode}-${width}-${name}.png`)});};
    const show=async name=>{if(phone)await page.locator(`.panel[data-on] [data-tab=${name}]`).tap();};
    const count=()=>page.locator('#count').innerText();
    const ready=()=>page.waitForFunction(()=>document.querySelector('video').readyState>=2&&document.querySelector('.transcript-word'));
    const more=async id=>{await page.locator('#moreBtn').click();await page.locator(id).click();};
    // Everything the real app keeps in this browser.
    const real=()=>page.evaluate(async()=>{
      const db=await new Promise((yes,no)=>{const r=indexedDB.open('video-review',1);r.onupgradeneeded=()=>r.result.createObjectStore('kv');r.onsuccess=()=>yes(r.result);r.onerror=()=>no(r.error);});
      const all=kind=>new Promise((yes,no)=>{const r=db.transaction('kv').objectStore('kv')[kind]();r.onsuccess=()=>yes(r.result);r.onerror=()=>no(r.error);});
      const kept=JSON.stringify([{...localStorage},await all('getAllKeys'),await all('getAll')]);db.close();return kept;
    });

    await page.goto(base);await page.locator('#gateDemo').waitFor();
    assert.equal(await page.locator('#gateDemo').innerText(),'Try the demo');
    for(const id of ['#leaveDemo','#restartDemo'])assert.equal(await page.locator(id).isVisible(),false,`${id} is for the demo only.`);
    // Both choices are whole and can be pressed, with room to read the question.
    const choices=async where=>{
      await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(Promise.all(document.querySelector('#dock').getAnimations({subtree:true}).map(motion=>motion.finished.catch(()=>{})))))))); // A layout change can cancel an animation; the next geometry assertions check the settled screen.
      const inside=await page.locator('#gate').boundingBox(),boxes=[];
      for(const id of ['#gateBtn','#gateDemo']){const button=page.locator(id),box=await button.boundingBox();assert.ok(box,`${id} shows ${where}.`);assert.equal(box.height,44);assert.ok(box.x>=inside.x&&box.x+box.width<=inside.x+inside.width&&box.y>=inside.y&&box.y+box.height<=inside.y+inside.height,`${id} is whole ${where}.`);await button.click({trial:true});boxes.push(box);}
      assert.equal(boxes[0].y,boxes[1].y,`Side by side ${where}.`);
      const text=await page.locator('.gate-text').boundingBox();assert.ok(text.height>=44&&text.width>=140,`The question can be read ${where}: ${JSON.stringify(text)}`);
    };
    await choices(`at ${width}`);
    await shot('start');
    if(phone){
      for(const [w,h] of [[320,844],[844,390],[568,320]]){await page.setViewportSize({width:w,height:h});await choices(`at ${w} by ${h}`);if(w===844)assert.ok(await page.locator('.gate-text').evaluate(text=>text.clientHeight>=text.scrollHeight),'The whole question is in sight on a phone held sideways.');await shot(`start-${w}x${h}`);}
      await page.setViewportSize({width,height:844});
    }else{
      // A narrow, low Video panel, the size it can get beside Comments on a phone held sideways.
      const resize=css=>page.locator('.screen').evaluate((screen,css)=>{screen.style.cssText=css;},css);
      await resize('flex:none;width:361px;height:141px;--w:361px;--h:185px');await choices('in a narrow, low panel');await shot('start-narrow');await resize('');
    }
    if(phone){
      for(const [panelWidth,screenHeight] of [[448,320],[250,390]]){
      const side={root:{dir:'row',sizes:[panelWidth,640-panelWidth],children:[{dir:'col',sizes:[1,1,1],children:['video','timeline','text'].map(key=>({tabs:[key],active:key}))},{tabs:['comments'],active:'comments'}]},hidden:[]};
      await page.setViewportSize({width:640,height:screenHeight});
      await page.evaluate(side=>localStorage.setItem('techies-review-panels',JSON.stringify({wide:side,narrow:side})),side);
      await page.reload();await page.locator('#gateDemo').waitFor();await choices(`at 640 by ${screenHeight} beside Comments, Video wanted ${panelWidth}px`);
      await page.locator('.gate-text').evaluate(text=>{text.scrollTop=text.scrollHeight;});
      assert.ok(await page.locator('.gate-text').evaluate(text=>text.scrollTop+text.clientHeight>=text.scrollHeight-1),'The last question line can be read');
      }
      await page.evaluate(()=>localStorage.removeItem('techies-review-panels'));await page.setViewportSize({width,height:844});await page.reload();await page.locator('#gateDemo').waitFor();
    }
    // The comment box takes no words before a video is open.
    await show('comments');const note=page.locator('#noteText'),at=await note.boundingBox(),middle=[at.x+at.width/2,at.y+at.height/2];
    await (phone?page.touchscreen.tap(...middle):page.mouse.click(...middle));await page.keyboard.type('lost');
    assert.equal(await note.evaluate(box=>box===document.activeElement),false,'The comment box is off before the demo.');assert.equal(await note.inputValue(),'');
    await show('video');
    await page.evaluate(()=>localStorage.setItem('techies-review-cuts','off'));
    const before=await real();asked.length=sockets.length=0;

    await page.locator('#gateDemo').click();await ready();
    assert.equal(await page.locator('body').getAttribute('data-mode'),'demo');
    const suite=page.locator('techies-suite[app="video"][placement="header"]');
    assert.equal(await suite.getAttribute('enable-helper'),null);
    await suite.getByRole('button',{name:'Techies apps',exact:true}).click();
    assert.equal(await suite.locator('[aria-current="page"]').innerText(),'Video Review');
    await shot('suite');
    await page.keyboard.press('Escape');
    assert.equal(await suite.getByRole('dialog').isVisible(),false);
    assert.equal(await page.locator('#videoTitle').innerText(),DEMO.video.title);
    assert.equal(await page.locator('#gate').isVisible(),false);
    for(const id of ['#addVideo','#agentBtn'])assert.equal(await page.locator(id).isVisible(),false,`${id} has no use in the demo.`);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'The page is no wider than the screen.');
    await page.locator('video').evaluate(async v=>{v.muted=true;await v.play();await new Promise(r=>setTimeout(r,400));v.pause();if(!(v.currentTime>.1))throw Error('The demo video does not play.');});
    await shot('video');
    assert.equal(await page.locator('#waveformToggle').getAttribute('aria-pressed'),'false');
    assert.equal(await page.evaluate(()=>window.demoDecodes),0,'Opening the demo does not decode its waveform');
    await page.locator('#waveformToggle').click();
    await page.waitForFunction(()=>window.demoDecodes>0&&document.querySelector('#waveformCanvas').ariaBusy==='false');
    assert.equal(await page.locator('#buildWaveform').isVisible(),false);
    assert.equal(await page.locator('#waveformCanvas').getAttribute('data-end-ms'),'20000');

    // The shared lists, opened and picked from as a person would. The zoom list keeps its rows while the video plays.
    const pick=async(select,name)=>{
      const host=page.locator('techies-select',{has:page.locator(select)}),row=host.getByRole('option',{name,exact:true});
      if(phone)await host.locator('.trigger').tap();else await host.locator('.trigger').click();
      if(phone)await row.tap();else await row.click({delay:150});
      assert.equal(await host.locator('.popup').isVisible(),false,`${select} closes after a choice`);
    };
    const windowMs=()=>page.locator('#waveformCanvas').evaluate(canvas=>Math.round(canvas.dataset.endMs-canvas.dataset.startMs));
    await page.evaluate(async()=>{const video=document.querySelector('video');video.muted=true;await video.play();});
    await pick('#waveformZoom','8 s');assert.equal(await page.evaluate(()=>document.querySelector('video').paused),false);
    await page.waitForFunction(()=>{const {startMs,endMs}=document.querySelector('#waveformCanvas').dataset;return Math.round(endMs-startMs)===8000;});
    await page.evaluate(()=>document.querySelector('video').pause());
    await pick('#waveformZoom','Fit video');assert.equal(await windowMs(),20000);

    // Versions come with their own real sample files, words and comments.
    await page.locator('#versionPicker .trigger').click();
    assert.deepEqual((await page.locator('#versionPicker [role=option]').allInnerTexts()).map(text=>text.replace(/\s+/g,' ').trim()),['Version 2 0:20','Version 1 0:18']);
    await page.locator('#versionPicker [role=option]').nth(1).click();await page.waitForFunction(()=>Math.abs(document.querySelector('video').duration-18)<.1);
    await show('comments');await page.locator('[data-filter=done]').click();await page.locator('.comment',{hasText:'The ending is cut off.'}).waitFor();
    await page.locator('#versionPicker .trigger').click();await page.locator('#versionPicker [role=option]').first().click();await page.waitForFunction(()=>Math.abs(document.querySelector('video').duration-20)<.1);
    await page.locator('[data-filter=open]').click();

    // Comments: both writers, all five labels, the label filter, an answer and a resolved comment.
    await show('comments');
    await (phone?note.tap():note.click());await page.keyboard.type('Typed in the demo');assert.equal(await note.inputValue(),'Typed in the demo');await note.fill('');await note.press('Escape');
    assert.equal(await count(),String(open.length));
    assert.deepEqual([...new Set(await page.locator('.pin-author').allTextContents())].sort(),['AI','L','…']);
    await page.getByRole('button',{name:'Choose comment at this time'}).first().click();
    await page.locator('#markerMenu button',{hasText:'Try the dots on this crowded bit.'}).click();
    assert.equal(await page.locator('#markerMenu').isVisible(),false);
    const filter=page.locator('#labelFilter');
    await pick('#labelFilter','Music');assert.equal(await page.locator('.comment').count(),open.filter(c=>c.labels.includes('Music')).length);
    for(const label of ['Edit','Graphics','Important','Music','SFX']){
      await filter.selectOption(label,{force:true});
      assert.equal(await page.locator('.comment').count(),open.filter(c=>c.labels.includes(label)).length,label);
      assert.ok(await page.locator('.comment').count()>0,`${label} has a comment.`);
    }
    await filter.selectOption('',{force:true});await shot('comments');
    await page.locator('[data-filter=done]').click();assert.equal(await page.locator('.comment').count(),done);
    await page.locator('[data-filter=open]').click();

    // A comment of your own is kept in this tab.
    await page.locator('#noteText').fill('My own comment');
    await page.locator('#composer').getByRole('button',{name:'Music',exact:true}).click();
    await page.locator('#saveNote').click();
    await page.locator('.comment',{hasText:'My own comment'}).waitFor();
    if(!phone)assert.equal(await page.locator('#saveState').innerText(),'Saved in this tab');
    await page.reload();await ready();await show('comments');
    assert.equal(await count(),String(open.length+1));
    await page.locator('.comment',{hasText:'My own comment'}).waitFor();

    // What needs a second tab or an agent plays by itself: an edit that clashes, and a request while a reply is typed.
    const box=async(text,name)=>{const comment=page.locator('.comment',{hasText:text});await comment.hover();await comment.getByRole('button',{name,exact:true}).click();return page.locator('.comment',{has:page.locator('.edit-box')});};
    const clash=await box('Another tab changes it at the same time.','Edit');await clash.locator('.edit-box').fill('My own version');await clash.getByRole('button',{name:'Save',exact:true}).click();
    await clash.getByText('This comment changed while you were editing it.').waitFor();
    assert.equal(await clash.locator('.saved-now').innerText(),'Edit this comment and save it. Another tab wrote this line.');await shot('clash');
    await clash.getByRole('button',{name:'Save your words',exact:true}).click();await page.locator('.comment',{hasText:'My own version'}).waitFor();
    const answer=await box('I ask to open version 1.','Reply');await answer.locator('.edit-box').fill('Half a reply');
    await page.locator('#agentWants').waitFor();assert.equal(await page.locator('#agentWantsText').innerText(),'The AI wants to open Moving shapes, version 1.');await shot('wants');
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'The request fits the screen.');
    await page.locator('#agentWantsOpen').click();await page.waitForFunction(()=>Math.abs(document.querySelector('video').duration-18)<.1);
    await page.locator('#versionPicker .trigger').click();await page.locator('#versionPicker [role=option]').first().click();await page.waitForFunction(()=>Math.abs(document.querySelector('video').duration-20)<.1);
    assert.equal(await answer.locator('.edit-box').inputValue(),'Half a reply');await answer.getByRole('button',{name:'Cancel',exact:true}).click();

    // The transcript, and a search that finds its words.
    await show('text');
    assert.equal(await page.locator('.transcript-word').count(),DEMO.transcript.words.length);
    await shot('transcript');
    assert.equal(await page.locator('.source-removal-words').innerText(),'This sentence was removed.');
    await page.locator('.source-restore').click();await page.getByRole('button',{name:'Restore requested',exact:true}).waitFor();
    assert.ok(await page.evaluate(()=>JSON.parse(sessionStorage.getItem('techies-review-demo')).state.comments.some(c=>c.editRequest?.type==='restore'&&c.editRequest.quote==='This sentence was removed.')));
    // A note on chosen words says where it went, and waits for no agent.
    await page.locator('.transcript-word').nth(3).click();await page.locator('#transcriptNote').fill('A note on one word');await page.locator('#transcriptNote').press('Enter');
    await page.waitForFunction(()=>document.querySelector('#barStatus').textContent);
    assert.equal(await page.locator('#barStatus').innerText(),'Your note is saved in this demo.');await shot('note');
    await page.keyboard.press('Escape');
    await page.locator('#libraryBtn').click();await page.locator('#librarySearch').fill('bounces twice');
    await page.locator('.library-snippet',{hasText:'bounces twice'}).waitFor();
    assert.equal(await page.locator('.library-open small').innerText(),'Studio Helper · 01 Final');
    for(const selector of ['.library-remove','.library-footer'])assert.equal(await page.locator(selector).filter({visible:true}).count(),0,`${selector} has no use in the demo.`);
    await page.keyboard.press('Escape');

    // The panels can be put away, and the demo starts again as it was.
    if(!phone){
      await page.locator('#panelsBtn').click();await page.locator('#panelsMenu button',{hasText:'Timeline'}).click();await page.keyboard.press('Escape');
      await page.waitForFunction(()=>!document.querySelector('.panel[data-on][data-panel=timeline]'));
      await page.reload();await ready();assert.equal(await page.locator('.panel[data-on][data-panel=timeline]').count(),0,'The layout is kept in this tab.');
    }
    // Words that are not saved come back after a reload. Starting again clears them, but not those typed in the real app before.
    await show('comments');await page.locator('#noteText').fill('Half a thought');await page.reload();await ready();await show('comments');
    assert.equal(await page.locator('#noteText').inputValue(),'Half a thought');await page.evaluate(()=>sessionStorage.setItem('techies-review-drafts','{}'));
    await page.locator('#moreBtn').click();await shot('more');
    for(const id of ['#backupBtn','#importBtn','#removeVideo','#openDemo'])assert.equal(await page.locator(id).isVisible(),false,`${id} has no use in the demo.`);
    await Promise.all([page.waitForEvent('load'),page.locator('#restartDemo').click()]);await ready();
    await show('comments');assert.equal(await count(),String(open.length),'Started again.');assert.equal(await page.locator('#noteText').inputValue(),'');assert.equal(await page.evaluate(()=>sessionStorage.getItem('techies-review-drafts')),'{}');
    if(!phone)assert.equal(await page.locator('.panel[data-on][data-panel=timeline]').count(),1);

    // Nothing of it reaches the real app: not its library, its settings, its server or an agent.
    assert.equal(await real()===before,true,'The real library and settings stay unchanged');
    assert.deepEqual(sockets,[],'No link to agents.');
    assert.deepEqual(asked.filter(path=>path.startsWith('/api/')),[],'Nothing asked of the server but files.');
    assert.equal(await readFile(join(temp,'manifest.json'),'utf8'),'[]');
    assert.deepEqual(JSON.parse(await readFile(join(temp,'comments.json'),'utf8')).comments,[]);

    await page.locator('#leaveDemo').click();await page.locator('#gateDemo').waitFor();
    assert.equal(new URL(page.url()).search,'');assert.equal(await page.locator('body').getAttribute('data-mode'),mode);
    await more('#openDemo');await ready();assert.equal(await page.locator('body').getAttribute('data-mode'),'demo','The More menu opens it too.');
    assert.deepEqual(errors,[]);
    await context.close();

    // A first visit straight to the demo does not even make the real library in this browser.
    const first=await browser.newContext({viewport:{width,height:844}}),direct=await first.newPage();
    await direct.goto(base+'/?demo');await direct.locator('.transcript-word').first().waitFor({state:'attached'});
    assert.deepEqual(await direct.evaluate(async()=>(await indexedDB.databases()).map(db=>db.name)),[]);
    await first.close();
    console.log(`PASS the demo, ${mode==='local'?'on this computer':'hosted'}, at ${width}`);
  }
  const blocked=await browser.newContext(),blockedPage=await blocked.newPage();
  await blockedPage.addInitScript(()=>{
    for(const name of ['getItem','setItem','clear']){const method=Storage.prototype[name];Storage.prototype[name]=function(...args){if(this===sessionStorage)throw Error('Storage blocked');return method.apply(this,args);};}
  });
  await blockedPage.goto(base+'/?demo');
  await blockedPage.waitForFunction(()=>document.querySelector('#video').readyState>=2&&document.querySelector('.transcript-word'),null,{timeout:8000});
  await blockedPage.locator('#noteText').fill('A comment without browser storage');await blockedPage.locator('#saveNote').click();
  await blockedPage.locator('.comment',{hasText:'A comment without browser storage'}).waitFor();await blocked.close();
  console.log('PASS the demo plays and accepts comments when session storage methods throw');
}finally{await browser?.close();server.kill();await rm(temp,{recursive:true,force:true});}
