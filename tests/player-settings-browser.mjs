// Player settings acceptance test (TOOLS-581): speed menu, arrow step, time format, theater, full screen, the
// Comments panel coming back for a comment, and that the choices come back after a reload. Creates synthetic media; never opens real reviews.
import {chromium} from 'playwright';
import {spawn,spawnSync} from 'node:child_process';
import {mkdtemp,readFile,writeFile,mkdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,dirname,basename} from 'node:path';
import assert from 'node:assert/strict';
const root=resolve('.'),temp=await mkdtemp(join(tmpdir(),'video-player-settings-'));
const python=process.env.VIDEO_REVIEW_PYTHON||join(process.env.LOCALAPPDATA,'Programs/Python/Python313/python.exe');
const port=Number(process.env.PLAYER_SETTINGS_PORT||8895),base=`http://127.0.0.1:${port}`;
const media=join(temp,'player.mp4'),durationMs=6000;
const encoded=spawnSync('ffmpeg',['-v','error','-y','-f','lavfi','-i','color=c=0x1b1f3b:s=640x360:r=30:d=6','-f','lavfi','-i','sine=frequency=330:sample_rate=48000:duration=6','-c:v','libx264','-preset','ultrafast','-pix_fmt','yuv420p','-c:a','aac','-b:a','64k','-shortest',media],{windowsHide:true,encoding:'utf8'});
assert.equal(encoded.status,0,encoded.stderr);
const words=[];for(let n=0;n<20;n++){const startMs=200+n*280;words.push({id:'word-'+n,text:n%5===4?'end.':'word',startMs,endMs:startMs+200});}
await writeFile(join(temp,'manifest.json'),JSON.stringify([{id:'player',title:'Player test',label:'Synthetic',path:media,fps:30,durationMs},{id:'second',title:'Second video',label:'Synthetic',path:media,fps:30,durationMs}]));
await writeFile(join(temp,'comments.json'),JSON.stringify({comments:[{id:'seeded-note',videoId:'player',author:'you',text:'Seeded note',startMs:3000,endMs:null,status:'open',createdAt:'2026-01-01T00:00:00Z',replies:[]}]}));await mkdir(join(temp,'transcripts'));
await writeFile(join(temp,'transcripts/player.json'),JSON.stringify({words,cuts:[],revision:'synthetic-player'}));
const server=spawn(python,[join(root,'server.py'),'--port',String(port),'--data-dir',temp],{cwd:root,windowsHide:true,stdio:'ignore'});
let browser;
try{
 for(let i=0;i<60;i++){try{if((await fetch(base+'/api/local')).ok)break;}catch{/* the server is still starting; try again */}await new Promise(r=>setTimeout(r,100));}
 browser=await chromium.launch({headless:true});
 const watchDecodes=p=>p.addInitScript(()=>{
   window.decodes=[];
   const decode=OfflineAudioContext.prototype.decodeAudioData;
   OfflineAudioContext.prototype.decodeAudioData=function(...args){
    window.decodes.push(document.querySelector('video').currentSrc);
    if(window.failDecode)throw new DOMException('Cannot decode','EncodingError');
    return decode.apply(this,args);
   };
  });
 const errors=[];
 // The browser library may have a transcript and no file yet. An agent can also replace the open render.
 {
  const p=await browser.newPage();
  p.setDefaultTimeout(7000);
  p.on('pageerror',e=>errors.push(e.message));
  await p.route('**/api/local',route=>route.fulfill({json:{local:false}}));
  await p.addInitScript(()=>{delete window.showOpenFilePicker;});
  await watchDecodes(p);
  let relay;
  await p.routeWebSocket('**/api/tab/**',socket=>{relay=socket;});
  await p.goto(base);
  const choose=async(button,file)=>{
   const [picker]=await Promise.all([p.waitForEvent('filechooser'),p.locator(button).click()]);
   await picker.setFiles(file);
  };
  const videos=['one','two'].map(id=>({id,title:id,label:id,durationMs,fps:30}));
  await p.locator('#moreBtn').click();
  await choose('#importBtn',{name:'library.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({videos,comments:[]}))});
  const prompt=()=>p.locator('#gateTitle',{hasText:'Open the video'}).waitFor();
  await prompt();await choose('#gateBtn',media);
  await p.waitForFunction(()=>document.querySelector('video').readyState>=1);
  await p.locator('#videoSelect').selectOption('two',{force:true});await prompt();
  await p.locator('#waveformToggle').click();
  assert.equal(await p.locator('#waveformStatus').textContent(),'','No build while waiting for the second file');
  assert.deepEqual(await p.evaluate(()=>window.decodes),[]);
  const opened=async(length,count)=>{
   await p.locator('#gate').waitFor({state:'hidden'});
   await p.waitForFunction(()=>document.querySelector('video').readyState>=1);
   await p.waitForFunction(n=>window.decodes.length>=n,count);
   const canvas=p.locator('#waveformCanvas[aria-busy=false]');
   await canvas.waitFor();
   assert.ok(await p.locator('#buildWaveform').isHidden());
   // The synthetic tone has bars well above the centre line across the whole video.
   assert.ok(await canvas.evaluate(c=>{
    const row=c.getContext('2d').getImageData(0,Math.floor(c.height/2)-5,c.width,1).data;
    return row.filter((v,i)=>i%4===3&&v>0).length>c.width/2;
   }),'Sound bars fill the new waveform');
   assert.equal(await p.locator('#waveformStatus').textContent(),'');
   assert.equal(await p.locator('#waveformCanvas').getAttribute('data-end-ms'),String(length));
  };
  await choose('#gateBtn',media);await opened(durationMs,1);
  await p.locator('#waveformZoom').selectOption('4',{force:true});
  await p.locator('#waveformZoom').selectOption('fit',{force:true});
  const shorter=join(temp,'shorter.mp4');
  const render=spawnSync('ffmpeg',['-v','error','-i',media,'-t','4','-c','copy',shorter],{encoding:'utf8'});
  assert.equal(render.status,0,render.stderr);
  relay.send(JSON.stringify({type:'op',op:{id:'replace',cmd:{action:'open-video',videoId:'two',render:{durationMs:4000}}}}));
  await p.locator('#gateTitle',{hasText:'Updated cut ready'}).waitFor();
  await choose('#gateBtn',{name:'player.mp4',mimeType:'video/mp4',buffer:await readFile(shorter)});
  await opened(4000,2);
  await p.close();
  console.log('PASS browser file prompt, automatic build on attach and shorter replacement render');
 }
 // Start with a clean browser, then try the old saved "on" setting. Without server loudness, cuts use word times.
 const comments=await readFile(join(temp,'comments.json'));
 for(const width of [1440,390]){
  const p=await browser.newPage({viewport:{width,height:width===390?844:900},isMobile:width===390,hasTouch:width===390});
  p.on('pageerror',e=>errors.push(e.message));
  await p.route('**/api/loudness/**',route=>route.fulfill({status:503,body:''}));
  await watchDecodes(p);
  const toggle=p.locator('#waveformToggle'),retry=p.locator('#buildWaveform');
  const timeline=async()=>{
   await p.waitForFunction(()=>document.querySelector('video').readyState>=1);
   assert.equal(await toggle.getAttribute('aria-pressed'),'false','Waveform starts off');
   assert.ok(await p.locator('#seek').isVisible());
   await p.locator('.track .pin-author').waitFor();
   assert.ok(await p.locator('#waveformPanel').isHidden());
   assert.deepEqual(await p.evaluate(()=>window.decodes),[]);
  };
  const built=async count=>{
   await p.waitForFunction(n=>window.decodes.length>=n&&!document.querySelector('#waveformStatus').textContent,count);
   assert.equal(await p.evaluate(()=>window.decodes.length),count);
   assert.ok(await p.locator('#waveformCanvas').isVisible());
   assert.ok(await retry.isHidden());
  };
  await p.goto(base);await timeline();
  if(process.env.WAVEFORM_SHOTS)await p.screenshot({path:process.env.WAVEFORM_SHOTS+'/timeline-'+width+'.png'});
  await p.evaluate(()=>localStorage.setItem('techies-review-waveform','true'));
  await p.reload();await timeline();
  const word=p.locator('.transcript-word').nth(3);
  await word.click();await p.locator('.bar-delete').click();
  await p.locator('.removed-word').waitFor();
  assert.deepEqual(await p.evaluate(()=>window.decodes),[],'Deleting a word needs no waveform');
  await p.locator('#undoTranscriptCut').click();await p.locator('.removed-word').waitFor({state:'detached'});
  await p.keyboard.press('Escape');
  await toggle.click();await built(1);
  assert.ok(await p.locator('#waveformPanel .pin-author').first().isVisible());
  if(process.env.WAVEFORM_SHOTS)await p.screenshot({path:process.env.WAVEFORM_SHOTS+'/waveform-'+width+'.png'});
  await toggle.click();await p.locator('.track .pin-author').first().waitFor();
  await toggle.click();await built(1);
  await p.locator('#videoSelect').selectOption('second',{force:true});await built(2);
  assert.match(await p.evaluate(()=>window.decodes.at(-1)),/\/media\/second/);
  await p.evaluate(()=>window.failDecode=true);
  await p.locator('#videoSelect').selectOption('player',{force:true});await retry.waitFor();
  assert.equal(await retry.innerText(),'Retry');
  assert.match(await p.locator('#waveformStatus').innerText(),/could not read the audio/);
  const attempts=await p.evaluate(()=>{window.failDecode=false;return window.decodes.length;});
  await retry.click();await built(attempts+1);
  await p.reload();await built(1);
  await p.close();
  await writeFile(join(temp,'comments.json'),comments);
  console.log('PASS timeline, markers, old setting, text cut, automatic waveform, second video, retry and reload at '+width);
 }
 const context=await browser.newContext({viewport:{width:1440,height:900}}),page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
 const ready=async()=>{await page.waitForSelector('.transcript-word',{state:'attached'});await page.waitForFunction(()=>document.querySelector('video').readyState>=2);};
 await page.goto(base);await ready();
 const ms=()=>page.locator('video').evaluate(v=>Math.round(v.currentTime*1000));
 // The open settings menu sits 8px above the gear, or 8px below it when there is no room above.
 const nextToGear=async()=>{await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));const m=await page.locator('#settingsMenu').boundingBox(),g=await page.locator('#settingsBtn').boundingBox();return Math.abs(m.y+m.height+8-g.y)<=4||Math.abs(g.y+g.height+8-m.y)<=4;};
const panel=key=>`.panel[data-panel=${key}]`;
 /** Lets go of the focus and any menu, without touching the player. */
 const away=()=>page.mouse.click(600,22);
 /** Where a thing is once the panels have stopped moving. */
 const settled=async selector=>{
  await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  await page.evaluate(()=>Promise.allSettled(document.querySelector('#dock').getAnimations({subtree:true}).map(motion=>motion.finished)));
  return page.locator(selector).boundingBox();
 };
 const inView=async selector=>{const box=await page.locator(selector).boundingBox();return box&&box.x>=0&&box.y>=0&&box.x+box.width<=1440&&box.y+box.height<=900;};

 // The seek bar stays in place after a marker click. Space should play from there.
 await page.locator('.pin').click();await page.keyboard.press('Space');
 assert.equal(await page.locator('video').evaluate(v=>v.paused),false,'Space plays after clicking a marker');
 await page.keyboard.press('Space');await page.locator('#waveformToggle').click();
 await page.reload();await ready();

 // Speed: a menu with exactly 0.5×, 1× and 2×; the button shows the speed the video really plays at.
 assert.equal(await page.locator('#speed').innerText(),'1×');
 await page.locator('#speed').click();
 assert.equal(await page.locator('#speedMenu').isVisible(),true);assert.equal(await page.locator('#speed').getAttribute('aria-expanded'),'true');
 assert.deepEqual(await page.locator('#speedMenu button').allInnerTexts(),['0.5×','1×','2×']);
 assert.ok(await inView('#speedMenu'),'The speed menu opens fully on screen.');
 await page.locator('[data-speed="2"]').click();
 assert.equal(await page.locator('#speedMenu').isVisible(),false);
 assert.equal(await page.locator('video').evaluate(v=>v.playbackRate),2);
 assert.equal(await page.locator('#speed').innerText(),'2×');assert.equal(await page.locator('[data-speed="2"]').getAttribute('aria-pressed'),'true');
 await page.locator('#speed').click();await page.keyboard.press('Escape');
 assert.equal(await page.locator('#speedMenu').isVisible(),false,'Escape closes the menu.');
 assert.equal(await page.evaluate(()=>document.activeElement.id),'speed','Escape hands focus back to the button.');
 // Another video starts at 1× again.
 await page.locator('#videoSelect').selectOption('second',{force:true});await page.waitForFunction(()=>document.querySelector('video').readyState>=2&&document.querySelector('#speed').textContent==='1×');
 assert.equal(await page.locator('video').evaluate(v=>v.playbackRate),1,'A newly chosen video plays at 1×.');
 await page.locator('#videoSelect').selectOption('player',{force:true});await ready();
 await page.locator('[data-speed]').first().evaluate(n=>n.click());await page.locator('[data-speed="1"]').evaluate(n=>n.click());
 // Keyboard: a speed chosen with Enter hands focus back to the speed button; the button says the speed aloud.
 await page.locator('#speed').focus();await page.keyboard.press('Enter');await page.locator('[data-speed="2"]').focus();await page.keyboard.press('Enter');
 assert.equal(await page.locator('video').evaluate(v=>v.playbackRate),2);
 assert.equal(await page.evaluate(()=>document.activeElement.id),'speed','Choosing a speed with the keyboard keeps focus on the speed button.');
 assert.equal(await page.locator('#speed').getAttribute('aria-label'),'Playback speed, 2×');
 await page.locator('[data-speed="1"]').evaluate(n=>n.click());
 // Space on a menu button opens its menu and does not start the video.
 await page.locator('#settingsBtn').focus();await page.keyboard.press(' ');
 assert.equal(await page.locator('#settingsMenu').isVisible(),true,'Space opens the settings menu.');
 assert.equal(await page.locator('video').evaluate(v=>v.paused),true,'Space on the settings button does not play the video.');
 await page.keyboard.press('Escape');
 // With words selected, the first Escape only closes the menu; the next one leaves the edit bar.
 // Word 5 starts at 1600 ms, exactly on a frame, so the frame-step checks below still step a whole frame.
 await page.locator('.transcript-word').nth(5).click();assert.equal(await page.locator('#transcriptSelection').isVisible(),true);
 await page.locator('#speed').click();await page.evaluate(()=>document.activeElement.blur());await page.keyboard.press('Escape');
 assert.equal(await page.locator('#speedMenu').isVisible(),false,'Escape closes the speed menu.');
 assert.equal(await page.locator('#transcriptSelection').isVisible(),true,'The same Escape keeps the word selection and its edit bar.');
 await page.keyboard.press('Escape');assert.equal(await page.locator('#transcriptSelection').isVisible(),false,'The next Escape leaves the edit bar.');

 // Arrow keys step one frame by default; the time reads min:sec with the frame beside it.
 assert.match(await page.locator('#currentTime').innerText(),/^\d+:\d\d\.\d{3}$/);
 await away();
 let before=await ms();await page.keyboard.press('ArrowRight');
 assert.ok(Math.abs(await ms()-before-33)<=2,'→ steps one frame at 30 fps.');

 // Settings: arrow keys step one second; the time switches to frames.
 await page.locator('#settingsBtn').click();assert.ok(await inView('#settingsMenu'),'The settings menu opens fully on screen.');
 await page.locator('[data-setting="arrows"][data-value="seconds"]').click();
 assert.equal(await page.locator('#settingsMenu').isVisible(),true,'Choosing a setting keeps the menu open, so the change shows on it.');
 assert.equal(await page.locator('[data-setting="arrows"][data-value="seconds"]').getAttribute('aria-pressed'),'true');
 await page.locator('[data-setting="time"][data-value="frames"]').click();
 assert.match(await page.locator('#currentTime').innerText(),/^\d+$/);assert.equal(await page.locator('#duration').innerText(),'180 frames');
 assert.match(await page.locator('#frameInfo').innerText(),/^\d+:\d\d\.\d{3}$/);
 await away();assert.equal(await page.locator('#settingsMenu').isVisible(),false);
 before=await ms();await page.keyboard.press('ArrowRight');
 assert.ok(Math.abs(await ms()-before-1000)<=2,'→ steps one second in the "1 second" setting.');
 before=await ms();await page.keyboard.press('.');
 assert.ok(Math.abs(await ms()-before-33)<=2,'. still steps one frame.');
 assert.equal(await page.locator('#nextFrame').getAttribute('title'),'Next frame (.)');
 before=await ms();await page.locator('#transcriptText').focus();await page.keyboard.press('ArrowRight');
 assert.equal(await ms(),before,'Arrow keys inside the transcript are left to the transcript.');
 // The waveform choice survives a reload.
 assert.equal(await page.locator('#waveformCanvas').isVisible(),true,'The waveform is on screen for the arrow check.');
 before=await ms();await page.locator('#waveformCanvas').focus();await page.keyboard.press('ArrowRight');
 assert.ok(Math.abs(await ms()-before-33)<=2,'The waveform steps its own frame, without the player adding a second.');

 // Theater: the video takes the width of the page, and the saved panels come back after it.
 const normal=(await settled(panel('video'))).width;
 await page.locator('#settingsBtn').click();await page.locator('#theaterItem').click();
 const theater=(await settled(panel('video'))).width;
 assert.equal(await page.locator('#theaterItem').getAttribute('aria-pressed'),'true');
 assert.ok(theater>normal+300,`Theater makes the picture bigger (${normal} → ${theater}).`);
 assert.equal(await page.locator(panel('comments')).isVisible(),false,'Theater hides the Comments panel.');
 assert.ok(await nextToGear(),'After Theater changes the layout, the open settings menu is still beside the gear.');
 await away();
 await page.locator('#settingsBtn').click();await page.locator('#theaterItem').click();
 assert.equal(await page.locator('#theaterItem').getAttribute('aria-pressed'),'false');
 assert.ok(Math.abs((await settled(panel('video'))).width-normal)<2,'Theater off gives the old size back.');
 assert.equal(await page.locator(panel('comments')).isVisible(),true,'Theater off brings the Comments panel back.');
 await away();
 // Theater shows the picture even when the Video panel is hidden.
 await page.locator(panel('video')+' .panel-close').click();await settled('#dock');
 assert.equal(await page.locator('video').isVisible(),false);
 await page.locator('#settingsBtn').click();await page.locator('#theaterItem').click();await settled('#dock');
 assert.equal(await page.locator('video').isVisible(),true,'Theater brings a hidden picture back.');
 assert.equal(await page.locator('#theaterItem').getAttribute('aria-pressed'),'true');
 // Escape closes the menu even when focus is not inside it.
 await page.evaluate(()=>document.activeElement.blur());await page.keyboard.press('Escape');
 assert.equal(await page.locator('#settingsMenu').isVisible(),false,'Escape closes the menu from anywhere.');

 // Full screen from the settings menu.
 await page.locator('#settingsBtn').click();await page.locator('#fullscreenItem').click();
 await page.waitForFunction(()=>document.fullscreenElement?.id==='dock');
 await page.evaluate(()=>document.exitFullscreen());await page.waitForFunction(()=>!document.fullscreenElement);

 // Writing a comment leaves theater and shows the Comments panel; so does opening a comment from its timeline mark.
 await page.keyboard.press('c');await settled('#dock');
 assert.equal(await page.locator(panel('comments')).isVisible(),true,'Writing a comment shows the Comments panel.');
 assert.equal(await page.locator('body').evaluate(n=>n.classList.contains('theater')),false,'Writing a comment leaves theater.');
 await page.locator('#noteText').press('Escape');
 await page.locator(panel('comments')+' .panel-close').click();await settled('#dock');
 assert.equal(await page.locator(panel('comments')).isVisible(),false);
 await page.locator('.pin').click();await settled('#dock');
 assert.equal(await page.locator(panel('comments')).isVisible(),true,'Opening a comment from its timeline mark brings the Comments panel back.');
 await page.locator(panel('comments')+' .panel-close').click();await settled('#dock');
 await page.locator('#settingsBtn').click();await page.locator('#theaterItem').click();await away();

 // The choices are kept in this browser.
 await page.reload();await ready();
 assert.equal(await page.locator('body').evaluate(n=>n.classList.contains('theater')),true,'Theater is kept.');
 assert.ok(await inView('#play')&&await inView('#settingsBtn'),'Theater keeps the play row on screen.');
 assert.equal(await page.locator('[data-setting="arrows"][data-value="seconds"]').getAttribute('aria-pressed'),'true');
 assert.match(await page.locator('#currentTime').innerText(),/^\d+$/);
 assert.equal(await page.locator('#speed').innerText(),'1×','A new page starts at normal speed.');

 // Phone width: the menus still open on screen.
 await page.setViewportSize({width:390,height:844});
 await page.locator('#settingsBtn').scrollIntoViewIfNeeded();await page.locator('#settingsBtn').click();
 const box=await page.locator('#settingsMenu').boundingBox();assert.ok(box.x>=0&&box.x+box.width<=390&&box.y>=0&&box.y+box.height<=844,'The settings menu fits a phone screen.');
 assert.equal(await page.locator('#theaterItem').isVisible(),false,'Theater is a wide-screen choice.');
 // A fresh phone page with nothing saved: the menu still fits.
 const phone=await (await browser.newContext({viewport:{width:390,height:844}})).newPage();phone.on('pageerror',e=>errors.push(e.message));
 await phone.goto(base);await phone.waitForSelector('.transcript-word');
 await phone.locator('#settingsBtn').scrollIntoViewIfNeeded();await phone.locator('#settingsBtn').click();
 const phoneBox=await phone.locator('#settingsMenu').boundingBox();assert.ok(phoneBox.x>=0&&phoneBox.x+phoneBox.width<=390,`The settings menu fits a fresh phone page (left ${Math.round(phoneBox.x)}).`);

 assert.deepEqual(errors,[]);
 console.log('PASS: speed menu, arrow step, time format, theater, full screen, comments bringing their panel back, saved choices and phone menus.');
}finally{
 await browser?.close();server.kill();await new Promise(r=>server.once('exit',r));assert.equal(dirname(temp),resolve(tmpdir()));assert.ok(basename(temp).startsWith('video-player-settings-'));await rm(temp,{recursive:true,force:true});
}
