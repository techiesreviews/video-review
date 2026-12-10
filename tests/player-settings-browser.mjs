// Player settings acceptance test (TOOLS-581): speed menu, arrow step, time format, theater, full screen, hiding the
// side panel, and that the choices come back after a reload. Creates synthetic media; never opens real reviews.
import {chromium} from 'playwright';
import {spawn,spawnSync} from 'node:child_process';
import {mkdtemp,writeFile,mkdir,rm} from 'node:fs/promises';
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
 const context=await browser.newContext({viewport:{width:1440,height:900}}),page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 const ready=async()=>{await page.waitForSelector('.transcript-word');await page.waitForFunction(()=>document.querySelector('video').readyState>=2);};
 await page.goto(base);await ready();
 const ms=()=>page.locator('video').evaluate(v=>Math.round(v.currentTime*1000));
 // The open settings menu sits 8px above the gear, or 8px below it when there is no room above.
 const nextToGear=async()=>{await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));const m=await page.locator('#settingsMenu').boundingBox(),g=await page.locator('#settingsBtn').boundingBox();return Math.abs(m.y+m.height+8-g.y)<=4||Math.abs(g.y+g.height+8-m.y)<=4;};
const inView=async selector=>{const box=await page.locator(selector).boundingBox();return box&&box.x>=0&&box.y>=0&&box.x+box.width<=1440&&box.y+box.height<=900;};

 // Speed: a menu with exactly 0.5×, 1× and 2×; the button shows the speed the video really plays at.
 assert.equal(await page.locator('#speed').innerText(),'1×');
 await page.locator('#speed').click();
 assert.equal(await page.locator('#speedMenu').isVisible(),true);assert.equal(await page.locator('#speed').getAttribute('aria-expanded'),'true');
 assert.deepEqual(await page.locator('#speedMenu button').allInnerTexts(),['0.5×','1×','2×']);
 assert.ok(await inView('#speedMenu'),'The speed menu opens fully on screen above the listening-view transport.');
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
 await page.locator('#toggleTranscriptView').click();
 assert.match(await page.locator('#currentTime').innerText(),/^\d+:\d\d\.\d{3}$/);
 await page.locator('.stage').click({position:{x:5,y:5}});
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
 await page.locator('.stage').click({position:{x:5,y:5}});assert.equal(await page.locator('#settingsMenu').isVisible(),false);
 before=await ms();await page.keyboard.press('ArrowRight');
 assert.ok(Math.abs(await ms()-before-1000)<=2,'→ steps one second in the "1 second" setting.');
 before=await ms();await page.keyboard.press('.');
 assert.ok(Math.abs(await ms()-before-33)<=2,'. still steps one frame.');
 assert.equal(await page.locator('#nextFrame').getAttribute('title'),'Next frame (.)');
 before=await ms();await page.locator('#transcriptText').focus();await page.keyboard.press('ArrowRight');
 assert.equal(await ms(),before,'Arrow keys inside the transcript are left to the transcript.');
 // The waveform is shown by default.
 assert.equal(await page.locator('#waveformCanvas').isVisible(),true,'The waveform is on screen for the arrow check.');
 before=await ms();await page.locator('#waveformCanvas').focus();await page.keyboard.press('ArrowRight');
 assert.ok(Math.abs(await ms()-before-33)<=2,'The waveform steps its own frame, without the player adding a second.');

 // Theater: the picture grows to fill the stage, and leaves the listening view.
 const normal=(await page.locator('.player').boundingBox()).width;
 await page.locator('#settingsBtn').click();await page.locator('#theaterItem').click();
 const theater=(await page.locator('.player').boundingBox()).width;
 assert.equal(await page.locator('#theaterItem').getAttribute('aria-pressed'),'true');
 assert.ok(theater>normal+300,`Theater makes the picture bigger (${normal} → ${theater}).`);
 assert.ok(await nextToGear(),'After Theater changes the layout, the open settings menu is still beside the gear.');
 await page.locator('.stage').click({position:{x:5,y:5}});
 await page.locator('#settingsBtn').click();await page.locator('#theaterItem').click();
 assert.equal(await page.locator('#theaterItem').getAttribute('aria-pressed'),'false');assert.ok((await page.locator('.player').boundingBox()).width<normal+5,'Theater off gives the old size back.');
 await page.locator('.stage').click({position:{x:5,y:5}});
 await page.locator('#toggleTranscriptView').click();await page.locator('#settingsBtn').click();await page.locator('#theaterItem').click();
 assert.equal(await page.locator('body').evaluate(n=>n.classList.contains('transcript-only')),false,'Theater brings the picture back from the listening view.');
 assert.ok(await nextToGear(),'Coming back from the listening view, the open settings menu is still beside the gear.');
 assert.equal(await page.locator('#theaterItem').getAttribute('aria-pressed'),'true');
 // With Theater saved but the picture hidden, Theater is not ticked, and choosing it brings the picture back.
 await page.locator('.stage').click({position:{x:5,y:5}});await page.locator('#toggleTranscriptView').click();await page.locator('#settingsBtn').click();
 assert.equal(await page.locator('#theaterItem').getAttribute('aria-pressed'),'false','Theater is not ticked while the picture is hidden.');
 await page.locator('#theaterItem').click();
 assert.equal(await page.locator('body').evaluate(n=>n.classList.contains('transcript-only')),false,'Choosing Theater again brings the picture back.');
 assert.equal(await page.locator('#theaterItem').getAttribute('aria-pressed'),'true');
 // Escape closes the menu even when focus is not inside it.
 await page.evaluate(()=>document.activeElement.blur());await page.keyboard.press('Escape');
 assert.equal(await page.locator('#settingsMenu').isVisible(),false,'Escape closes the menu from anywhere.');

 // Full screen from the settings menu.
 await page.locator('#settingsBtn').click();await page.locator('#fullscreenItem').click();
 await page.waitForFunction(()=>document.fullscreenElement?.id==='player');
 await page.evaluate(()=>document.exitFullscreen());await page.waitForFunction(()=>!document.fullscreenElement);

 // Hide panel: the stage takes the width; writing a comment brings the panel back.
 const narrow=(await page.locator('.stage').boundingBox()).width;
 await page.locator('#togglePanel').click();
 assert.equal(await page.locator('#sidePanel').isVisible(),false);
 assert.equal(await page.locator('#togglePanel').innerText(),'Show panel');assert.equal(await page.locator('#togglePanel').getAttribute('aria-pressed'),'true');
 assert.ok((await page.locator('.stage').boundingBox()).width>narrow+300,'The stage takes the side panel\'s space.');
 await page.locator('.stage').click({position:{x:5,y:5}});await page.keyboard.press('c');
 assert.equal(await page.locator('#sidePanel').isVisible(),true,'Writing a comment brings the side panel back.');
 assert.equal(await page.locator('#togglePanel').innerText(),'Hide panel');
 await page.locator('#noteText').press('Escape');await page.locator('#togglePanel').click();
 await page.locator('.pin').click();
 assert.equal(await page.locator('#sidePanel').isVisible(),true,'Opening a comment from its timeline mark brings the side panel back.');
 assert.equal(await page.locator('#togglePanel').innerText(),'Hide panel');
 await page.locator('#togglePanel').click();

 // The choices are kept in this browser.
 await page.reload();await ready();
 assert.equal(await page.locator('body').evaluate(n=>n.classList.contains('theater')&&n.classList.contains('panel-hidden')),true);
 assert.ok(await inView('#play')&&await inView('#settingsBtn'),'Theater with the panel hidden keeps the play row on screen.');
 assert.equal(await page.locator('[data-setting="arrows"][data-value="seconds"]').getAttribute('aria-pressed'),'true');
 assert.match(await page.locator('#currentTime').innerText(),/^\d+$/);
 assert.equal(await page.locator('#speed').innerText(),'1×','A new page starts at normal speed.');

 // Phone width: the menus still open on screen.
 await page.setViewportSize({width:390,height:844});await page.locator('#togglePanel').click();
 await page.locator('#settingsBtn').scrollIntoViewIfNeeded();await page.locator('#settingsBtn').click();
 const box=await page.locator('#settingsMenu').boundingBox();assert.ok(box.x>=0&&box.x+box.width<=390&&box.y>=0&&box.y+box.height<=844,'The settings menu fits a phone screen.');
 assert.equal(await page.locator('#theaterItem').isVisible(),false,'Theater is a wide-screen choice.');
 // A fresh phone page (side panel shown, nothing saved) puts the gear near the left edge; the menu still fits.
 const phone=await (await browser.newContext({viewport:{width:390,height:844}})).newPage();phone.on('pageerror',e=>errors.push(e.message));
 await phone.goto(base);await phone.waitForSelector('.transcript-word');
 await phone.locator('#settingsBtn').scrollIntoViewIfNeeded();await phone.locator('#settingsBtn').click();
 const phoneBox=await phone.locator('#settingsMenu').boundingBox();assert.ok(phoneBox.x>=0&&phoneBox.x+phoneBox.width<=390,`The settings menu fits a fresh phone page (left ${Math.round(phoneBox.x)}).`);

 assert.deepEqual(errors,[]);
 console.log('PASS: speed menu, arrow step, time format, theater, full screen, hide panel, saved choices and phone menus.');
}finally{
 await browser?.close();server.kill();await new Promise(r=>server.once('exit',r));assert.equal(dirname(temp),resolve(tmpdir()));assert.ok(basename(temp).startsWith('video-player-settings-'));await rm(temp,{recursive:true,force:true});
}
