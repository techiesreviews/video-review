// Words a person types in a comment, a reply or an edit are never lost, saved twice or replaced without asking.
// Every case runs hosted (comments in the browser) or against the local app, at desktop and phone width, on a small
// made-up review. Run: node tests/typed-words-browser.mjs (needs Playwright and Python).
// TYPED_FILTER=<part of a name> runs those cases only; TYPED_SHOTS=<folder> saves pictures, light and dark.
import assert from 'node:assert/strict';
import {mkdir,readFile} from 'node:fs/promises';
import {BOXES} from '../web/drafts.js';
import {second,video,button,card,composer,hosted,local,openBox,pause,runner,screenshots,until,wants} from './review-pages.mjs';

const shots=process.env.TYPED_SHOTS;
if(shots)await mkdir(shots,{recursive:true});

const both=[hosted,local];
const showComments=async(page,width)=>{if(width===390)await page.locator('.panel[data-on] [data-tab=comments]').click();await composer(page).waitFor();};
const {check,enqueue,run}=runner({suite:'typed-words-browser',filter:process.env.TYPED_FILTER,show:showComments,workers:8});
const showPanel=async(page,width,tab)=>{if(width===390)await page.locator(`.panel[data-on] [data-tab=${tab}]`).click();};
const selectVideo=(page,id)=>page.locator('#videoSelect').evaluate((n,value)=>{n.value=value;n.onchange({target:n});},id);
const goTo=async(page,id)=>{await selectVideo(page,id);await page.waitForFunction(title=>document.querySelector('#videoTitle').textContent===title,id==='v'?'Review':'Another video');};
const shot=(page,name,width)=>screenshots(page,shots,name,width);

// Words need a video to belong to.
const noMessage=page=>page.locator('#toast:not(.show)').waitFor({state:'attached',timeout:8000}); // It could lie over what is pressed next.
/** Runs in the page: notes where the next press comes down, at that moment. A box that is off lets a press through to what holds it. */
const notePress=()=>{window.landed=null;addEventListener('pointerdown',({target,pointerType,isTrusted,clientX:x,clientY:y})=>{
  const box=document.querySelector('#noteText'),{left,right,top,bottom}=box.getBoundingClientRect();
  window.landed={by:pointerType,real:isTrusted,onBox:x>=left&&x<right&&y>=top&&y<bottom,through:target.contains(box)&&!!target.closest('.panel[data-on][data-panel=comments]')};
},{capture:true,once:true});};
/** Presses the comment box once no panel moves any more. A press that comes down anywhere else, or on something over the box, fails. */
async function pressBox(page,width,when){
  await page.waitForFunction(()=>!document.querySelector('#dock').getAnimations({subtree:true}).some(({effect,playState})=>playState==='running'&&effect.target.classList.contains('panel')));
  const {x,y,width:w,height:h}=await composer(page).boundingBox(),touch=width===390;
  await page.evaluate(notePress);
  await (touch?page.touchscreen.tap(x+w/2,y+h/2):page.mouse.click(x+w/2,y+h/2));
  assert.deepEqual(await page.evaluate(()=>window.landed),{by:touch?'touch':'mouse',real:true,onBox:true,through:true},`${when}: the press came down on the comment box`);
}
/** Tries every way into the comment box: a press on it, the shortcuts and Tab. None may reach it. */
async function noWayIn(page,width,when){
  await noMessage(page);
  if(width===390)await page.locator('.panel[data-on] [data-tab=comments]').tap();
  const box=composer(page),inside=()=>page.evaluate(()=>document.querySelector('#composer').contains(document.activeElement));
  await box.waitFor();await pressBox(page,width,when);assert.equal(await inside(),false,`${when}: a press`);await page.keyboard.type('lost');
  for(const key of ['c','n']){await page.keyboard.press(key);assert.equal(await inside(),false,`${when}: ${key}`);}
  for(let i=0;i<60;i++){await page.keyboard.press('Tab');assert.equal(await inside(),false,`${when}: Tab`);}
  assert.equal(await box.inputValue(),'',when);
}
/** Takes both videos of the review out of the library, as a person does. */
async function emptyLibrary(page){
  page.on('dialog',dialog=>dialog.accept());await page.locator('#libraryBtn').click();
  for(const title of ['Another video','Review']){const remove=page.getByRole('button',{name:`Remove ${title} from library`,exact:true});await remove.click();await remove.waitFor({state:'detached'});}
  await page.waitForFunction(()=>document.querySelector('#videoTitle').textContent==='Video Review');
  await page.locator('#libraryBtn').click();await page.locator('#libraryMenu').waitFor({state:'hidden'});await noMessage(page);
}
check('without an open video the comment box takes no words, and what was typed comes back with its video',both,async({page,mode},width)=>{
  await composer(page).click();await page.keyboard.type('About Review');await emptyLibrary(page);
  await noWayIn(page,width,'after the last video is removed');await shot(page,'no-video-'+mode,width);
  if(mode==='local'){
    const path=async()=>{await page.locator('#gateBtn').click();await page.locator('#localVideoPath').fill('/no/such/video.mp4');};
    const cancel=async()=>{await page.locator('#localVideoDialog').getByText('Cancel',{exact:true}).click();await page.locator('#localVideoDialog').waitFor({state:'hidden'});};
    await path();await cancel();assert.equal(await page.locator('#localVideoError').textContent(),'');await noWayIn(page,width,'after a cancelled Add');
    await path();await page.locator('#localVideoConfirm').click();await until('the path is refused',async()=>!!await page.locator('#localVideoError').textContent());await cancel();
    await noWayIn(page,width,'after a failed Add');
  }
  await page.locator('#libraryBtn').click();await page.locator('#libraryRemoved').click();await page.locator('.library-open[data-id=v]').click();
  await page.waitForFunction(()=>document.querySelector('#videoTitle').textContent==='Review');await showComments(page,width);
  assert.equal(await composer(page).inputValue(),'About Review');
});
check('without an open video no words are lost around Add, and a comment belongs to the video on screen',[hosted],async({page,saved},width)=>{
  await emptyLibrary(page);
  // The page's next reads of a file wait, or fail, as on a slow or broken drive.
  await page.evaluate(()=>{const read=Blob.prototype.arrayBuffer;window.drive={waiting:0,mode:''};
    Blob.prototype.arrayBuffer=function(){if(drive.mode==='broken')return Promise.reject(Error('Unreadable'));if(drive.mode!=='slow')return read.call(this);drive.waiting++;return new Promise(go=>{drive.go=go;}).then(()=>read.call(this));};});
  const file=await readFile('web/demo/shapes.mp4'),drive=mode=>page.evaluate(mode=>{Object.assign(window.drive,{mode,waiting:0});},mode);
  const choose=async name=>{const picker=page.waitForEvent('filechooser');await page.locator('#libraryBtn').click();await page.locator('#libraryAdd').click();await (await picker).setFiles({name:name+'.mp4',mimeType:'video/mp4',buffer:file});await page.locator('#addConfirm:enabled').waitFor();};
  const waits=()=>page.waitForFunction(()=>drive.waiting>0),opens=name=>page.waitForFunction(name=>document.querySelector('#videoTitle').textContent===name,name);
  const go=()=>page.evaluate(()=>{drive.mode='';drive.go();}),target=async text=>(await saved()).filter(c=>c.text===text).map(c=>c.videoId.replace(/-[^-]*$/,''));
  await choose('first');await page.locator('#addDialog').getByText('Cancel',{exact:true}).click();await noWayIn(page,width,'after a cancelled Add');
  await drive('broken');await choose('first');await page.locator('#addConfirm').click();await page.locator('#toast.error').waitFor();await noWayIn(page,width,'after a failed Add');
  await drive('slow');await choose('first');await page.locator('#addConfirm').click();await waits();await noWayIn(page,width,'while the first video is added');
  await go();await opens('first');await showComments(page,width);
  await composer(page).fill('About the first');await composer(page).press('Enter');await until('it is saved',async()=>(await target('About the first')).length);
  await drive('slow');await choose('next');await page.locator('#addConfirm').click();await waits();
  await composer(page).fill('Still about the first');await composer(page).press('Enter');await until('it is saved',async()=>(await target('Still about the first')).length);
  await composer(page).fill('Not sent yet');await go();await opens('next');await showComments(page,width);assert.equal(await composer(page).inputValue(),'','The next video has its own empty box');
  assert.deepEqual([await target('About the first'),await target('Still about the first')],[['first'],['first']]);
  await page.locator('#videoSelect').evaluate(n=>{n.value=[...n.options].find(o=>o.value.startsWith('first')).value;n.onchange({target:n});});await opens('first');await showComments(page,width);
  assert.equal(await composer(page).inputValue(),'Not sent yet');
});

// A. An agent opens a video while the person types.
check('a comment being typed stays when an agent opens another video, and comes back with its version',both,async({page,ask,mode},width)=>{
  await composer(page).fill('Half a comment');await button(page.locator('#composer'),'Music').click();
  await page.locator('#stamp').click();await page.locator('#noteStart').fill('1');await page.locator('#noteEnd').fill('3');await page.locator('#noteEnd').press('Enter');
  const answer=await ask({videoId:'w',atMs:500});
  await wants(page).waitFor();
  assert.equal(await page.locator('#videoTitle').textContent(),'Review','The screen stays');
  assert.equal(await composer(page).inputValue(),'Half a comment');
  assert.match(await wants(page).innerText(),/The AI wants to open Another video/);
  if(mode==='hosted'){assert.equal(answer.ok,true);assert.equal(answer.result.opened,null,'The agent is not told that it is open');assert.equal(answer.result.waiting,'Other');}
  await shot(page,'wants',width);
  await button(wants(page),'Open').click();
  await page.waitForFunction(()=>document.querySelector('#videoTitle').textContent==='Another video');
  assert.equal(await wants(page).isVisible(),false);
  await showComments(page,width);
  assert.equal(await composer(page).inputValue(),'','The other video has its own empty box');
  await goTo(page,'v');
  assert.equal(await composer(page).inputValue(),'Half a comment');
  assert.deepEqual(await page.locator('#draftLabels [aria-pressed=true]').allTextContents(),['Music']);
  assert.equal(await page.locator('#stamp').textContent(),'0:01.000 – 0:03.000');
});
check('a reply and an edit being typed stay when an agent opens the same video or another',both,async({page,ask},width)=>{
  await (await openBox(page,'mine','Reply')).locator('.edit-box').fill('Half a reply');
  await (await openBox(page,'second','Edit')).locator('.edit-box').fill('Second, longer');
  await ask({videoId:'v'});await pause(400);
  assert.equal(await card(page,'mine').locator('.edit-box').inputValue(),'Half a reply');
  assert.equal(await card(page,'second').locator('.edit-box').inputValue(),'Second, longer');
  await ask({videoId:'v',atMs:5000,commentId:'second'});await wants(page).waitFor();
  assert.match(await wants(page).innerText(),/The AI wants to show Review at 0:05/);
  await ask({videoId:'w'});await wants(page).getByText('Another video').waitFor();
  assert.equal(await page.locator('#videoTitle').textContent(),'Review');
  await button(wants(page),'Open').click();await page.waitForFunction(()=>document.querySelector('#videoTitle').textContent==='Another video');
  await selectVideo(page,'v');await showComments(page,width);
  assert.equal(await card(page,'mine').locator('.edit-box').inputValue(),'Half a reply');
  assert.equal(await card(page,'second').locator('.edit-box').inputValue(),'Second, longer');
  // The filters hide comments, never words that are not sent yet.
  await page.locator('[data-filter=done]').click();
  assert.equal(await card(page,'mine').locator('.edit-box').inputValue(),'Half a reply');
});
check('an agent opens a video at once when nothing is typed, and Not now keeps the screen',both,async({page,ask})=>{
  await composer(page).fill('Words');await ask({videoId:'w'});await button(wants(page),'Not now').click();
  assert.equal(await wants(page).isVisible(),false);assert.equal(await page.locator('#videoTitle').textContent(),'Review');
  await composer(page).fill('');const answer=await ask({videoId:'w'});
  await page.waitForFunction(()=>document.querySelector('#videoTitle').textContent==='Another video');
  if(answer.result)assert.equal(answer.result.opened,'Other');
});

check('a time chosen on another render is dropped, and the words and labels stay',[hosted],async({page,ask},width)=>{
  await composer(page).fill('About this cut');await button(page.locator('#composer'),'Music').click();
  await page.locator('#stamp').click();await page.locator('#noteStart').fill('1');await page.locator('#noteEnd').fill('3');await page.locator('#noteEnd').press('Enter');
  assert.equal(await page.locator('#stamp').textContent(),'0:01.000 – 0:03.000');
  await selectVideo(page,'w');
  await ask({videoId:'v',render:{durationMs:6000,keepRanges:[[0,180]]}});
  await page.waitForFunction(()=>document.querySelector('#videoTitle').textContent==='Review');await showComments(page,width);
  assert.equal(await composer(page).inputValue(),'About this cut');
  assert.deepEqual(await page.locator('#draftLabels [aria-pressed=true]').allTextContents(),['Music']);
  assert.equal(await page.locator('#stamp').textContent(),'0:00.000');
});
check('a waiting request says open once its video is no longer the one on screen',both,async({page,ask},width)=>{
  await composer(page).fill('Words');await ask({videoId:'v',atMs:5000});await wants(page).getByText('The AI wants to show Review at 0:05.').waitFor();
  await selectVideo(page,'w');
  await wants(page).getByText('The AI wants to open Review at 0:05.').waitFor();
});

// B. Reply saves once, and its words stay until they are saved.
const enterTwice=box=>box.evaluate(n=>{for(let i=0;i<2;i++)n.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));});
check('Enter pressed twice on Reply saves one reply',both,async({page,saved})=>{
  const box=await openBox(page,'mine','Reply');await box.locator('.edit-box').fill('Once');
  await enterTwice(box.locator('.edit-box'));
  await box.locator('.reply').first().waitFor();await pause(300);
  assert.deepEqual((await saved()).find(c=>c.id==='mine').replies.map(r=>r.text),['Once']);
  assert.equal(await box.locator('.edit-box').count(),0,'The box closes once it is saved');
});
check('a reply whose save fails keeps its words, and trying again saves it once',[local],async({page,saved,hold,change},width)=>{
  const box=await openBox(page,'mine','Reply'),typing=box.locator('.edit-box');await typing.fill('Keep me');
  const line=await hold({lose:true});await typing.press('Enter');
  await until('the save is sent',()=>line.sent()===1);
  assert.equal(await typing.inputValue(),'Keep me','The words stay while the save runs');
  line.go();await box.getByText('No answer, so this may not be saved. Try again.').waitFor();
  await shot(page,'reply-failed',width);await line.stop();
  // Something else changes and the list is drawn again.
  await change(all=>{all.find(c=>c.id==='second').text='Second, changed';});
  await card(page,'second').getByRole('button',{name:'Resolve',exact:true}).click();await pause(300);
  assert.equal(await typing.inputValue(),'Keep me');
  await button(box,'Reply').click();await until('the box closes',async()=>!await typing.count());
  assert.deepEqual((await saved()).find(c=>c.id==='mine').replies.map(r=>r.text),['Keep me']);
});
check('a late save does not close another box, and letters typed after Enter stay',[local],async({page,saved,hold})=>{
  const first=await openBox(page,'mine','Reply');await first.locator('.edit-box').fill('One');
  const line=await hold();await first.locator('.edit-box').press('Enter');await until('the save is sent',()=>line.sent()===1);
  await first.locator('.edit-box').press('End');await first.locator('.edit-box').pressSequentially(' and two');
  const later=await openBox(page,'second','Edit');await later.locator('.edit-box').fill('Second, longer');
  line.go();await first.locator('.reply').waitFor();
  assert.equal(await first.locator('.reply p').innerText(),'One');
  assert.equal(await first.locator('.edit-box').inputValue(),'and two');
  assert.equal(await later.locator('.edit-box').inputValue(),'Second, longer');
  await button(first,'Reply').click();await until('both replies are saved',async()=>(await saved())[0].replies.length===2);
  assert.deepEqual((await saved())[0].replies.map(r=>r.text),['One','and two']);
});

const look=page=>page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
const answers=(change,id,...texts)=>change(all=>{for(const text of texts)all.find(c=>c.id===id).replies.push({id:text,author:'ai',text,createdAt:'2026-01-02T00:00:00Z'});});
check('what changes elsewhere shows around a reply being typed, and its box never leaves the page or its place',[local],async({page,change})=>{
  // Enough comments that the list scrolls.
  await change(all=>{for(let i=0;i<12;i++)all.push({...second,id:'more'+i,startMs:3000+i*100,text:'More '+i});});await look(page);await card(page,'more11').waitFor();
  const typing=(await openBox(page,'second','Reply')).locator('.edit-box');
  await typing.fill('Half a reply');
  await typing.evaluate(n=>{n.setSelectionRange(5,6);window.left=0;n.addEventListener('blur',()=>window.left++);
    new MutationObserver(all=>{for(const {removedNodes} of all)for(const gone of removedNodes)if(gone.contains(n))window.left++;}).observe(document.querySelector('#comments'),{childList:true,subtree:true});});
  const height=()=>typing.evaluate(n=>n.getBoundingClientRect().top),before=await height();
  await answers(change,'mine','First answer','Second answer');await answers(change,'second','Third answer');await look(page);
  await card(page,'mine').getByText('Second answer').waitFor();await card(page,'second').getByText('Third answer').waitFor();
  assert.deepEqual(await typing.evaluate(n=>[n.value,n.selectionStart,n.selectionEnd,document.activeElement===n,window.left]),['Half a reply',5,6,true,0]);
  assert.ok(Math.abs(await height()-before)<1,`The box moved from ${before} to ${await height()}`);
});
check('an edit box and labels nobody touched yet follow what changes elsewhere',[local],async({page,saved,change})=>{
  const box=await openBox(page,'mine','Edit'),typing=box.locator('.edit-box');
  await change(all=>{all.find(c=>c.id==='mine').text='Changed elsewhere';});await look(page);
  await until('the box shows the new text',async()=>await typing.inputValue()==='Changed elsewhere');
  await typing.fill('Changed here');await button(box,'Save').click();await until('it is saved',async()=>(await saved())[0].text==='Changed here');
  await typing.waitFor({state:'detached'});
  await card(page,'mine').hover();await button(card(page,'mine'),'Labels').click();
  await change(all=>{all.find(c=>c.id==='mine').labels=['Music'];});await look(page);
  await card(page,'mine').locator('.label-options [aria-pressed=true]').getByText('Music').waitFor();
});
check('labels a person has chosen do not follow a change made elsewhere',[local],async({page,saved,change})=>{
  const box=card(page,'mine');await box.hover();await button(box,'Labels').click();await button(box,'Music').click();
  await change(all=>{all.find(c=>c.id==='mine').labels=['SFX'];all.find(c=>c.id==='second').text='Drawn again';});await look(page);await card(page,'second').getByText('Drawn again').waitFor();
  assert.deepEqual(await box.locator('.label-options [aria-pressed=true]').allTextContents(),['Music']);
  await button(box,'Save').click();await until('both labels are saved',async()=>String([...(await saved())[0].labels].sort())==='Music,SFX');
});

// C. Words typed while a comment is being saved.
check('letters, a label and a time chosen while a comment is saving stay',[local],async({page,saved,hold},width)=>{
  const line=await hold(),box=composer(page);
  await box.fill('First');await box.press('Enter');await until('the save is sent',()=>line.sent()===1);
  await box.press('End');await box.pressSequentially(' then more');
  await button(page.locator('#composer'),'SFX').click();
  await page.locator('#stamp').click();await page.locator('#noteStart').fill('4');await page.locator('#noteStart').press('Enter');
  await box.evaluate(n=>n.setSelectionRange(11,15));
  line.go();await page.locator('.comment',{hasText:'First'}).waitFor();
  assert.equal(await box.inputValue(),'then more');
  assert.deepEqual(await box.evaluate(n=>[n.selectionStart,n.selectionEnd,document.activeElement===n]),[5,9,true],'“more” is still selected');
  assert.deepEqual(await page.locator('#draftLabels [aria-pressed=true]').allTextContents(),['SFX']);
  assert.equal(await page.locator('#stamp').textContent(),'0:04.000');
  const [sent]=(await saved()).filter(c=>c.text==='First');assert.deepEqual([sent.startMs,sent.labels],[0,[]]);
  await shot(page,'newer-words',width);
});
check('the same words typed again while a comment is saving are a new comment',[local],async({page,saved,hold})=>{
  const line=await hold(),box=composer(page);
  await box.fill('Again');await box.press('Enter');await until('the save is sent',()=>line.sent()===1);
  await box.fill('');await box.pressSequentially('Again');
  line.go();await page.locator('.comment',{hasText:'Again'}).waitFor();
  assert.equal(await box.inputValue(),'Again');
  await page.locator('#saveNote').click();await until('both are saved',async()=>(await saved()).filter(c=>c.text==='Again').length===2);
  await until('the box is empty',async()=>await box.inputValue()==='');
});
check('a comment that fails to save keeps its words, also after the box was used for others, and is saved once',[local],async({page,saved,hold})=>{
  const box=composer(page);let line=await hold({lose:true});
  await box.fill('Not lost');await box.press('Enter');await until('the save is sent',()=>line.sent()===1);
  line.go();await page.locator('#error').getByText('may not be saved').waitFor();await line.stop();
  assert.equal(await box.inputValue(),'Not lost');
  await page.locator('#saveNote').click();await until('the box is empty',async()=>await box.inputValue()==='');
  assert.equal((await saved()).filter(c=>c.text==='Not lost').length,1,'The first try had landed');
  line=await hold({fail:true});
  await box.fill('Sent first');await box.press('Enter');await until('the save is sent',()=>line.sent()===1);
  await box.fill('Written over it');line.go();await page.locator('#error').getByText('may not be saved').waitFor();
  assert.equal(await box.inputValue(),'Sent first\nWritten over it');
});
check('a comment saved after the person left the video leaves the box there empty and the new screen alone',[local],async({page,saved,hold},width)=>{
  const line=await hold(),box=composer(page);
  await box.fill('On its way');await box.press('Enter');await until('the save is sent',()=>line.sent()===1);
  await selectVideo(page,'w');await showComments(page,width);
  await box.fill('For the other video');line.go();await until('it is saved',async()=>(await saved()).some(c=>c.text==='On its way'));await pause(300);
  assert.equal(await box.inputValue(),'For the other video');
  await selectVideo(page,'v');await showComments(page,width);
  assert.equal(await box.inputValue(),'');
});

// D. Two editors on one comment.
check('an edit of a comment that changed elsewhere shows both texts and saves the one the person chooses',both,async({page,other,saved,mode},width)=>{
  const there=await other({deaf:true});await showComments(there,width);
  const text=async()=>(await saved()).find(c=>c.id==='mine').text;
  const here=await openBox(page,'mine','Edit'),theirs=await openBox(there,'mine','Edit');
  await here.locator('.edit-box').fill('Text from the first tab');await theirs.locator('.edit-box').fill('Text from the second tab');
  await button(here,'Save').click();await until('the first is saved',async()=>await text()==='Text from the first tab');
  await button(theirs,'Save').click();await theirs.getByText('This comment changed while you were editing it.').waitFor();
  assert.equal(await text(),'Text from the first tab','Nothing is overwritten');
  assert.equal(await theirs.locator('.saved-now').innerText(),'Text from the first tab');
  assert.equal(await theirs.locator('.edit-box').inputValue(),'Text from the second tab');
  const seen=await theirs.locator('.saved-now').evaluate(n=>{const a=n.getBoundingClientRect(),b=document.querySelector('#comments').getBoundingClientRect();return a.top>=b.top-1&&a.bottom<=b.bottom+1;});
  assert.ok(seen,'The saved text is in sight');
  await shot(there,`clash-${mode}`,width);
  await button(theirs,'Save your words').click();await until('the second is chosen',async()=>await text()==='Text from the second tab');
  await until('the box closes',async()=>!await theirs.locator('.edit-box').count());
  // And the other choice.
  if(mode==='local')await there.reload();else await there.goto('https://review.example');
  await showComments(there,width);await openBox(there,'mine','Edit');
  const again=await openBox(page,'mine','Edit');await again.locator('.edit-box').fill('Third');await button(again,'Save').click();
  await until('the third is saved',async()=>['Third','Text from the second tab'].includes(await text())&&!await again.locator('.edit-box').count()||await again.locator('.saved-now').count());
  if(await again.locator('.saved-now').count())await button(again,'Save your words').click();
  await until('the third is saved',async()=>await text()==='Third');
  await theirs.locator('.edit-box').fill('Never mind');await button(theirs,'Save').click();
  await button(theirs,'Keep the saved text').click();await theirs.locator('.edit-box').waitFor({state:'detached'});
  assert.equal(await text(),'Third');
});
check('an edit whose answer was lost saves the next words without asking about its own first try',[local],async({page,saved,hold})=>{
  const box=await openBox(page,'mine','Edit'),typing=box.locator('.edit-box');await typing.fill('A');
  const line=await hold({lose:true});await button(box,'Save').click();await until('the save is sent',()=>line.sent()===1);
  line.go();await box.getByText('may not be saved').waitFor();await line.stop();
  assert.equal((await saved())[0].text,'A','The first try had landed');
  await page.evaluate(()=>{window.asked=0;new MutationObserver(()=>{if(document.querySelector('.saved-now'))window.asked++;}).observe(document.querySelector('#comments'),{childList:true,subtree:true});});
  await typing.fill('AB');await button(box,'Save').click();await until('it is saved',async()=>(await saved())[0].text==='AB');
  await typing.waitFor({state:'detached'});assert.equal(await page.evaluate(()=>window.asked),0);
});
check('a refused note does not take the place of a reply being typed',[local],async({page,saved,change},width)=>{
  await (await openBox(page,'mine','Reply')).locator('.edit-box').fill('Half a reply');
  await card(page,'mine').locator('.ts').click();
  await showPanel(page,width,'text');
  const note=page.locator('#transcriptNote');await note.waitFor();
  await change(all=>{all.find(c=>c.id==='mine').text='Changed elsewhere';});
  await note.press('End');await note.pressSequentially(' and more');
  await page.getByText('This comment changed while you were editing it.').first().waitFor();
  assert.equal((await saved())[0].text,'Changed elsewhere');
  assert.equal(await note.inputValue(),'Mine and more','The note keeps its words');
  assert.equal(await card(page,'mine').locator('.edit-box').inputValue(),'Half a reply');
  assert.equal(await card(page,'mine').locator('.clash').count(),0);
});
check('a comment changed from the transcript’s note box does not replace newer text',[local],async({page,saved,change},width)=>{
  await card(page,'mine').locator('.ts').click();
  await showPanel(page,width,'text');
  const note=page.locator('#transcriptNote');await note.waitFor();assert.equal(await note.inputValue(),'Mine');
  await change(all=>{all.find(c=>c.id==='mine').text='Changed elsewhere';});
  await note.press('End');await note.pressSequentially(' and more');
  const box=card(page,'mine');await box.getByText('This comment changed while you were editing it.').waitFor();
  assert.equal((await saved())[0].text,'Changed elsewhere');
  assert.equal(await box.locator('.saved-now').innerText(),'Changed elsewhere');
  assert.equal(await box.locator('.edit-box').inputValue(),'Mine and more');
});

// Every box a person can type or choose in goes through the same steps (BOXES in web/drafts.js names them all).
const T='Words to keep',noteText=page=>page.locator('#transcriptNote'),valueOf=async box=>await box.count()&&await box.isVisible()?await box.inputValue():'';
const inCard=page=>card(page,'mine').locator('.edit-box');
const openedNote=save=>({
  type:async(page,width)=>{await card(page,'mine').locator('.ts').click();await showPanel(page,width,'text');await noteText(page).waitFor();await noteText(page).fill(T);},
  // Words that could not be saved before the note closed wait in the comment's own editor.
  read:async(page,width)=>{const typed=await valueOf(noteText(page));if(typed)return typed;await showPanel(page,width,'comments');return valueOf(inCard(page));},
  save:async page=>{if(await inCard(page).count())await button(card(page,'mine'),'Save').click();else await save(page);},
  stored:all=>all.filter(c=>c.id==='mine'&&c.text===T).length,left:'Mine'});
const boxes={
  comment:{type:page=>composer(page).fill(T),read:page=>valueOf(composer(page)),save:page=>composer(page).press('Enter'),stored:all=>all.filter(c=>c.text===T).length},
  edit:{type:async page=>(await openBox(page,'mine','Edit')).locator('.edit-box').fill(T),read:page=>valueOf(inCard(page)),save:page=>button(card(page,'mine'),'Save').click(),stored:all=>all.filter(c=>c.text===T).length},
  reply:{type:async page=>(await openBox(page,'mine','Reply')).locator('.edit-box').fill(T),read:page=>valueOf(inCard(page)),save:page=>button(card(page,'mine').locator('.reply-box'),'Reply').click(),stored:all=>all[0].replies.filter(r=>r.text===T).length},
  labels:{type:async page=>{await card(page,'mine').hover();await button(card(page,'mine'),'Labels').click();await button(card(page,'mine'),'Music').click();},words:'Music',
    read:async page=>(await card(page,'mine').locator('.label-options [aria-pressed=true]').allTextContents()).join(),save:page=>button(card(page,'mine'),'Save').click(),stored:all=>all.filter(c=>String(c.labels)==='Music').length},
  note:openedNote(()=>{}), // a pause in typing saves it
  'note, with Enter':openedNote(page=>noteText(page).press('Enter')),
  request:{type:async(page,width)=>{await showPanel(page,width,'text');await page.locator('.transcript-word').nth(1).click();await noteText(page).fill(T);},
    // The words wait for the next selection.
    read:async(page,width)=>{if(!await noteText(page).isVisible()){await showPanel(page,width,'text');await page.locator('.transcript-word').nth(1).click();}return noteText(page).inputValue();},
    save:page=>noteText(page).press('Enter'),stored:all=>all.filter(c=>c.text===T).length},
};
assert.deepEqual([...new Set(Object.keys(boxes).map(name=>name.split(',')[0]))].sort(),[...BOXES].sort(),'Every box in web/drafts.js is tried here');
// A field added to the page is named here: one that holds words or a choice about a video belongs in BOXES as well.
const fields=[...(await readFile('web/index.html','utf8')).matchAll(/<(?:input|textarea|select)\b[^>]*?\bid="([^"]+)"/g)].map(([,id])=>id).sort();
assert.deepEqual(fields,[...['noteText','noteStart','noteEnd'], // comment
  'transcriptNote', // note and request
  // Players, filters, a cut's times and the windows that add a video: nothing typed there belongs to a comment.
  'librarySearch','videoSelect','versionSelect','seek','waveformZoom','waveformIn','waveformOut','transcriptSearch','followTranscript','pauseThreshold','labelFilter','addTitle','addFps','localVideoPath','localVideoTitle'].sort());
for(const [name,box] of Object.entries(boxes))check(`every box: ${name}`,[local],async({page,saved,ask,hold},width)=>{
  const words=box.words??T,stored=async()=>box.stored(await saved()),keeps=async when=>assert.equal(await box.read(page,width),words,when);
  // A slow save that fails: the words count as typing all along, so an agent's request waits, also after the failure.
  let line=await hold({fail:true});await box.type(page,width);await box.save(page);await until('the save is sent',()=>line.sent()>0);
  await ask({videoId:'w'});await wants(page).waitFor();await button(wants(page),'Not now').click();
  line.go();await pause(400);await keeps('after a failed save');
  await ask({videoId:'w'});await wants(page).waitFor();assert.equal(await page.locator('#videoTitle').textContent(),'Review');
  await button(wants(page),'Open').click();await page.waitForFunction(()=>document.querySelector('#videoTitle').textContent==='Another video');await pause(300);
  await goTo(page,'v');await showPanel(page,width,'comments');await keeps('back from another video');await shot(page,'back-'+name.replace(/\W+/g,'-'),width);await line.stop();
  // A save that fails while another video is open.
  line=await hold({fail:true});await box.save(page);await until('the save is sent again',()=>line.sent()>0);
  await goTo(page,'w');line.go();await pause(400);await goTo(page,'v');await showPanel(page,width,'comments');await keeps('after a save that failed elsewhere');await line.stop();
  assert.equal(await stored(),0);
  // One that works while another video is open: saved once, and the box is empty.
  line=await hold();await box.save(page);await until('the save is sent a third time',()=>line.sent()>0);
  await goTo(page,'w');line.go();await until('it is saved',async()=>await stored()===1);await pause(300);await goTo(page,'v');await showPanel(page,width,'comments');await pause(300);
  assert.equal(await box.read(page,width),'','The box is empty once its words are saved');assert.equal(await stored(),1);
});
// A page that loads again shows the same words in the same box, in this tab only, until they are saved or cleared.
const again=async(page,width,meanwhile=()=>{})=>{await page.reload();await meanwhile();await page.waitForFunction(()=>document.querySelector('#videoTitle').textContent==='Review');if(width===390)await showPanel(page,width,'text');await page.locator('.transcript-word').first().waitFor();if(width===390)await showPanel(page,width,'comments');};
/** A real duplicate: the browser copies the tab's storage to the page it opens. */
async function duplicate(page){
  const box=composer(page);await box.fill(T);await until('they are kept',async()=>(await keptWords(page))?.includes(T));
  const opened=page.waitForEvent('popup');await page.evaluate(()=>{window.open(location.href);});const twin=await opened;await twin.locator('.transcript-word').first().waitFor({state:'attached'});
  return {box,twin};
}
const keptWords=page=>page.evaluate(()=>sessionStorage.getItem('techies-review-drafts'));
for(const [name,box] of Object.entries(boxes).filter(([name])=>!name.startsWith('note')))check(`after a reload: ${name}`,both,async({page,other:tab,saved},width)=>{
  const words=box.words??T,stored=async()=>box.stored(await saved()),keeps=async(on,when)=>assert.equal(await box.read(on,width),words,when);
  await box.type(page,width);await again(page,width);await keeps(page,'after a reload');await shot(page,'reload-'+name,width);
  // Its video stays the one it was for, and another tab starts empty.
  await goTo(page,'w');assert.equal(await box.read(page,width).catch(()=>''),'','not on another video');await page.reload();await page.waitForFunction(()=>document.querySelector('#videoTitle').textContent==='Another video');
  await goTo(page,'v');await showPanel(page,width,'comments');await keeps(page,'after a reload on another video');
  const beside=await tab();await goTo(beside,'v');await showPanel(beside,width,'comments');assert.equal(await box.read(beside,width),'','another tab does not get them');await beside.close();
  await again(page,width);await keeps(page,'also after the other tab');
  await box.save(page);await until('they are saved',async()=>await stored()===1);await until('nothing is kept',async()=>await keptWords(page)===null);
  await again(page,width);assert.equal(await box.read(page,width),'','saved words do not come back');assert.equal(await stored(),1);
});
for(const name of ['comment','reply','edit','labels','request','note'])check(`a reload while the ${name} is on its way keeps the words, or not when they were saved`,[local],async({page,saved,hold},width)=>{
  const box=boxes[name],stored=async()=>box.stored(await saved()),line=await hold({fail:true,reads:true});
  await box.type(page,width);await box.save(page);await until('the save is sent',()=>line.sent()>0);await again(page,width);line.go();await line.stop();
  assert.equal(await box.read(page,width),box.words??T,'not saved');assert.equal(await stored(),0);
  // The save lands, and the page is gone before it hears so.
  const lost=await hold({lose:true,reads:true});await box.save(page);await until('it is saved',async()=>await stored()===1);await again(page,width);lost.go();await lost.stop();
  assert.equal(await box.read(page,width),'','saved');assert.equal(await stored(),1);
});
for(const name of ['comment','reply','edit','labels','request','note'])check(`a refresh that is faster than the page's start keeps the words: ${name}`,[local],async({page},width)=>{
  const box=boxes[name],words=box.words??T;await goTo(page,'w');await composer(page).fill('About the other');await goTo(page,'v');await box.type(page,width);
  // The start's own read of the videos waits; a return to the tab reads them too, and is first.
  let first=true,go;const gate=new Promise(done=>go=done),slow=async route=>{if(!first)return route.continue();first=false;const response=await route.fetch();await gate;await route.fulfill({response});};
  await page.route('**/api/videos',slow);
  await again(page,width,async()=>{await until('the start waits',()=>!first);await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));});
  assert.equal(await box.read(page,width),words,'while the page starts');go();await pause(400);assert.equal(await box.read(page,width),words,'after the start');await page.unroute('**/api/videos',slow);
  await goTo(page,'w');await showPanel(page,width,'comments');assert.equal(await composer(page).inputValue(),'About the other');
  await goTo(page,'v');await showPanel(page,width,'comments');assert.equal(await box.read(page,width),words,'back from the other video');
});
/** Holds the start's own read of the videos. go(false) lets it fail. */
async function holdStart(page){
  let first=true,go;const gate=new Promise(done=>go=done);
  await page.route('**/api/videos',async route=>{if(!first)return route.fallback();first=false;const response=await route.fetch();await (await gate?route.fulfill({response}):route.abort());});
  return {go,waits:()=>until('the start waits',()=>!first)};
}
for(const ok of [true,false])check(`a comment that fails to save still says so when the page's start ${ok?'answers':'fails'} after it`,[local],async({page,hold},width)=>{
  const start=await holdStart(page);
  await again(page,width,async()=>{await start.waits();await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));});
  const line=await hold({fail:true});await composer(page).fill(T);await composer(page).press('Enter');await until('the save is sent',()=>line.sent()>0);line.go();
  const says=()=>page.evaluate(()=>['saveState','error'].map(id=>document.getElementById(id).textContent));
  await until('the save fails',async()=>(await says())[0]==='Not saved');const before=await says();assert.ok(before[1]);
  const ended=page.waitForEvent(ok?'requestfinished':'requestfailed',request=>request.url().endsWith('/api/videos'));start.go(ok);await ended;await pause(300);
  assert.deepEqual(await says(),before);assert.equal(await composer(page).inputValue(),T);await line.stop();
});
check("a page whose start fails shows an empty library at the next refresh, and the words with their video",[local],async({page},width)=>{
  await composer(page).fill(T);await until('they are kept',async()=>(await keptWords(page))?.includes(T));
  let library='down';await page.route('**/api/videos',route=>library==='down'?route.abort():library==='empty'?route.fulfill({json:[]}):route.fallback());
  await page.reload();await page.waitForFunction(()=>document.querySelector('#loading').textContent==='Could not open the review library.');
  const refresh=()=>page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
  library='empty';await refresh();await page.locator('#gateBtn').waitFor();
  assert.equal(await page.locator('#gateBtn').innerText(),'Choose a video…');assert.equal(await page.locator('#error').textContent(),'');assert.equal(await page.locator('#loading').isVisible(),false);
  await shot(page,'empty-after-failed-start',width);
  library='up';await refresh();await page.waitForFunction(()=>document.querySelector('#videoTitle').textContent==='Review');await showPanel(page,width,'comments');
  await until('the words are back',async()=>await composer(page).inputValue()===T);await composer(page).press('End');await page.keyboard.type('!');assert.equal(await composer(page).inputValue(),T+'!');
});
check('a duplicate of the tab starts empty, and the tab itself keeps its words through a reload',both,async({page,saved},width)=>{
  const {box,twin}=await duplicate(page);assert.equal(await composer(twin).inputValue(),'','the duplicate does not offer them');
  await again(page,width);assert.equal(await box.inputValue(),T);await box.press('Enter');await until('it is saved',async()=>boxes.comment.stored(await saved())===1);
  await twin.reload();await twin.locator('.transcript-word').first().waitFor({state:'attached'});assert.equal(await composer(twin).inputValue(),'');
  // Each has its own words from then on.
  await composer(twin).fill('Of the duplicate');await until('they are kept',async()=>(await keptWords(twin))?.includes('Of the duplicate'));await twin.reload();await twin.locator('.transcript-word').first().waitFor({state:'attached'});
  assert.equal(await composer(twin).inputValue(),'Of the duplicate');await again(page,width);assert.equal(await box.inputValue(),'');
});
check('a duplicate never takes words the tab itself goes on with and loads again',both,async({page},width)=>{
  const box=composer(page);await box.fill('Older words');await until('they are kept',async()=>(await keptWords(page))?.includes('Older words'));
  // The original is changed and loads again while the duplicate is still opening.
  const opened=page.waitForEvent('popup');await page.evaluate(()=>{window.open(location.href);});const twin=await opened;
  await box.fill('Newer words');await until('they are kept',async()=>(await keptWords(page))?.includes('Newer words'));await again(page,width);
  assert.equal(await box.inputValue(),'Newer words');await twin.locator('.transcript-word').first().waitFor({state:'attached'});assert.equal(await composer(twin).inputValue(),'');
});
check('the comment box takes no words before the page can keep them',both,async({page},width)=>{
  let go;const held=new Promise(done=>{go=done;});await page.route('**/app.js*',async route=>{await held;await route.fallback();});
  await page.reload({waitUntil:'commit'});const box=composer(page);await box.waitFor({state:'attached'});
  await box.evaluate(node=>node.focus());await page.keyboard.type('Too early');assert.equal(await box.inputValue(),'');
  go();await page.locator('.transcript-word').first().waitFor({state:'attached'});await showComments(page,width);
  await box.click();await page.keyboard.type('On time');assert.equal(await box.inputValue(),'On time');await until('they are kept',async()=>(await keptWords(page))?.includes('On time'));
});
check('words stay when the tab opens the same address again, or goes to another page and back',both,async({page},width)=>{
  const box=composer(page),ready=()=>page.locator('.transcript-word').first().waitFor({state:'attached'});await box.fill(T);await until('they are kept',async()=>(await keptWords(page))?.includes(T));
  const here=page.url();for(let i=0;i<3;i++){await page.goto(here);await ready();assert.equal(await box.inputValue(),T,'the same address again');}
  await page.goto('about:blank');await page.goBack();await ready();assert.equal(await box.inputValue(),T,'and back');
});
check('a closed tab that the browser opens again gets its words back',both,async({page,other:tab},width)=>{
  await composer(page).fill(T);await until('they are kept',async()=>(await keptWords(page))?.includes(T));const kept=await keptWords(page),next=await tab();
  await page.close();await next.evaluate(kept=>sessionStorage.setItem('techies-review-drafts',kept),kept);
  // The page that is going away writes what it holds, so the kept words are put back before the next one reads them.
  await next.addInitScript(kept=>sessionStorage.getItem('put-back')||(sessionStorage.setItem('techies-review-drafts',kept),sessionStorage.setItem('put-back','1')),kept);
  await again(next,width);assert.equal(await composer(next).inputValue(),T);
});
check('words, labels and a time come back together, and cleared ones do not',both,async({page},width)=>{
  const box=composer(page),pressed=()=>page.locator('#draftLabels [aria-pressed=true]').allTextContents();
  await box.fill('With a label');await button(page.locator('#composer'),'Music').click();await page.locator('#stamp').click();await page.locator('#noteStart').fill('4');await page.locator('#noteStart').press('Enter');
  await again(page,width);assert.deepEqual([await box.inputValue(),await pressed(),await page.locator('#stamp').textContent()],['With a label',['Music'],'0:04.000']);
  await box.fill('');await button(page.locator('#composer'),'Music').click();await page.locator('#clearRange').click();
  await (await openBox(page,'mine','Reply')).locator('.edit-box').fill('Never mind');await button(card(page,'mine').locator('.reply-box'),'Cancel').click();
  await again(page,width);assert.deepEqual([await box.inputValue(),await pressed(),await inCard(page).count(),await keptWords(page)],['',[],0,null]);
});
check('an edit that comes back shows both texts when its comment was changed meanwhile',[local],async({page,saved,change},width)=>{
  await boxes.edit.type(page);await change(all=>{all.find(c=>c.id==='mine').text='Changed elsewhere';});await again(page,width);
  assert.equal(await inCard(page).inputValue(),T);await button(card(page,'mine'),'Save').click();
  await card(page,'mine').getByText('This comment changed while you were editing it.').waitFor();assert.equal((await saved())[0].text,'Changed elsewhere');
});
check('full or blocked storage leaves typing and saving as they are',both,async({page,saved,errors},width)=>{
  await page.addInitScript(()=>{for(const name of ['getItem','setItem','removeItem']){const real=Storage.prototype[name];Storage.prototype[name]=function(...args){if(this===sessionStorage)throw new DOMException('Full','QuotaExceededError');return real.apply(this,args);};}});
  await again(page,width);await boxes.comment.type(page);await pause(500);assert.equal(await boxes.comment.read(page),T);
  await boxes.comment.save(page);await until('it is saved',async()=>boxes.comment.stored(await saved())===1);assert.deepEqual(errors,[]);
});
check('a note that could not be saved waits until the reply being typed on that comment is done',[local],async({page,hold,saved},width)=>{
  await (await openBox(page,'mine','Reply')).locator('.edit-box').fill('Half a reply');
  await boxes.note.type(page,width);const line=await hold({fail:true});await until('the save is sent',()=>line.sent()>0);
  await goTo(page,'w');line.go();await pause(400);await goTo(page,'v');await showPanel(page,width,'comments');
  assert.equal(await inCard(page).inputValue(),'Half a reply');await line.stop();
  await button(card(page,'mine').locator('.reply-box'),'Cancel').click();
  assert.equal(await inCard(page).inputValue(),T);await button(card(page,'mine'),'Save').click();await until('it is saved',async()=>boxes.note.stored(await saved())===1);
});
check('letters typed after Enter on a new request stay when another video opens before it is saved',[local],async({page,hold,saved},width)=>{
  const line=await hold();await boxes.request.type(page,width);await boxes.request.save(page);await until('the save is sent',()=>line.sent()>0);
  await noteText(page).press('End');await noteText(page).pressSequentially(' and more');await goTo(page,'w');line.go();
  await until('it is saved',async()=>boxes.request.stored(await saved())===1);await pause(300);await goTo(page,'v');
  assert.equal(await boxes.request.read(page,width),'and more');
});
check('labels or a time chosen for the next comment stay with their video, without words and after a save',[local],async({page,hold,saved},width)=>{
  const pressed=()=>page.locator('#draftLabels [aria-pressed=true]').allTextContents(),box=composer(page);
  const line=await hold();await box.fill('Sent');await box.press('Enter');await until('the save is sent',()=>line.sent()===1);
  await button(page.locator('#composer'),'Music').click();await page.locator('#stamp').click();await page.locator('#noteStart').fill('4');await page.locator('#noteStart').press('Enter');
  await goTo(page,'w');assert.deepEqual(await pressed(),[]);line.go();await until('it is saved',async()=>(await saved()).some(c=>c.text==='Sent'));await pause(300);
  await goTo(page,'v');await showComments(page,width);
  assert.deepEqual([await box.inputValue(),await pressed(),await page.locator('#stamp').textContent()],['',['Music'],'0:04.000']);
  // Without any save, one at a time.
  await page.locator('#clearRange').click();await goTo(page,'w');await goTo(page,'v');assert.deepEqual(await pressed(),['Music']);
  await button(page.locator('#composer'),'Music').click();await page.locator('#stamp').click();await page.locator('#noteStart').fill('2');await page.locator('#noteStart').press('Enter');
  await goTo(page,'w');await goTo(page,'v');assert.deepEqual([await pressed(),await page.locator('#stamp').textContent()],[[],'0:02.000']);
});
check('a request that is carried out clears an older one that waits',both,async({page,ask})=>{
  await composer(page).fill('Words');await ask({videoId:'w'});await wants(page).waitFor();
  await composer(page).fill('');await ask({videoId:'v',atMs:3000});await page.locator('#toast.show').waitFor();
  assert.equal(await wants(page).isVisible(),false);
});
check('a request whose video is still loading leaves the video the person opened meanwhile alone',[hosted],async({page,ask})=>{
  const third={...video,id:'x',title:'Third video',label:'Third'};
  await page.locator('#moreBtn').click();const chooser=page.waitForEvent('filechooser');await page.locator('#importBtn').click();
  await (await chooser).setFiles({name:'third.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({videos:[third],comments:[],transcripts:{}}))});
  await page.waitForFunction(()=>[...document.querySelector('#videoSelect').options].some(o=>o.value==='x'));
  // The browser takes its time to find the file of the agent's video.
  await page.evaluate(()=>{const get=IDBObjectStore.prototype.get;let free;window.free=new Promise(done=>free=done);window.letGo=free;window.held=0;
    IDBObjectStore.prototype.get=function(key){if(key==='handle:w'){window.held++;Object.defineProperty(this.transaction,'oncomplete',{set(done){this.addEventListener('complete',()=>window.free.then(done));}});}return get.call(this,key);};});
  const asked=ask({videoId:'w',atMs:5000});await page.waitForFunction(()=>window.held>0);
  await page.locator('#videoSelect').evaluate(n=>{n.value='x';n.onchange({target:n});});await page.waitForFunction(()=>document.querySelector('#videoTitle').textContent==='Third video');
  await page.evaluate(()=>{window.said='';new MutationObserver(()=>window.said+=document.querySelector('#toastText').textContent).observe(document.querySelector('#toastText'),{childList:true});window.letGo();});
  const answer=await asked;await pause(300);
  assert.equal(answer.result.opened,null,'The agent is not told that it is open');assert.match(answer.result.note,/^Not shown:/);
  assert.equal(await page.locator('#videoTitle').textContent(),'Third video');
  assert.equal(await page.evaluate(()=>window.said),'','Nothing says that the agent opened a video');
});

// Two boxes at once: words in the first on their way, then words in the second.
const openNote=async(page,width,id)=>{await showPanel(page,width,'comments');await card(page,id).locator('.ts').click();await showPanel(page,width,'text');await noteText(page).waitFor();};
const openTitle=(page,title)=>page.waitForFunction(value=>document.querySelector('#videoTitle').textContent===value,title);
check('words in a second note are kept while the first note is still being saved',[local],async({page,hold,saved,ask},width)=>{
  const line=await hold();await openNote(page,width,'mine');await noteText(page).fill('First note');await noteText(page).press('Enter');await until('the save is sent',()=>line.sent()===1);
  await openNote(page,width,'second');await noteText(page).fill('Second note');line.go();
  await until('the first is saved',async()=>(await saved())[0].text==='First note');
  await ask({videoId:'w'});await until('the agent’s video opens or waits',async()=>await wants(page).isVisible()||await page.locator('#videoTitle').textContent()==='Another video');
  if(await wants(page).isVisible())await button(wants(page),'Open').click();
  await openTitle(page,'Another video');await until('the second is saved',async()=>(await saved())[1].text==='Second note');
});
check('a note whose comment has an edit with other words waits beside it, and so does a second one',[local],async({page,hold,saved,change},width)=>{
  await (await openBox(page,'mine','Edit')).locator('.edit-box').fill('Words of the edit');
  await change(all=>{all.find(c=>c.id==='mine').text='Changed elsewhere';});
  const said=()=>page.getByText('This comment changed while you were editing it.').first().waitFor();
  await openNote(page,width,'mine');await noteText(page).fill('Words of the note');await said();
  // Each opens after the words before it lost their box.
  await openNote(page,width,'second');await pause(300);const line=await hold({fail:true});
  await openNote(page,width,'mine');await noteText(page).fill('Words of another note');await until('a save is sent',()=>line.sent()>0);line.go();await openNote(page,width,'second');await pause(300);await line.stop();
  await showPanel(page,width,'comments');const seen=[];
  for(let i=0;i<3;i++){await inCard(page).waitFor();seen.push(await inCard(page).inputValue());await card(page,'mine').locator('.edit-row .link').click();await pause(100);}
  assert.deepEqual(seen,['Words of the edit','Words of the note','Words of another note']);assert.equal(await inCard(page).count(),0);
  assert.equal((await saved())[0].text,'Changed elsewhere');
});
check('a new request sent again after a lost answer is saved once, and the same words later are a new one',[local],async({page,hold,saved},width)=>{
  const line=await hold({lose:true}),count=async()=>boxes.request.stored(await saved());await boxes.request.type(page,width);await boxes.request.save(page);await until('the save is sent',()=>line.sent()===1);
  line.go();await page.locator('#toast').getByText('may not be saved').waitFor();await line.stop();assert.equal(await count(),1);
  await noteText(page).press('Enter');await until('the box is empty',async()=>await noteText(page).inputValue()==='');assert.equal(await count(),1);
  await noteText(page).fill(T);await noteText(page).press('Enter');await until('the second is saved',async()=>await count()===2);
});
for(const box of ['comment','reply'])check(`words typed over a ${box} whose answer is lost are saved, and the lost ones once`,[local],async({page,hold,saved},width)=>{
  const typing=box==='comment'?composer(page):inCard(page),line=await hold({lose:true});
  await pairBoxes[box].type(page,width,'mine','Alpha');await pairBoxes[box].save(page,'mine');await until('the save is sent',()=>line.sent()===1);
  await typing.fill('Bravo');line.go();await until('both are in the box',async()=>await typing.inputValue()==='Alpha\nBravo');await line.stop();
  await pairBoxes[box].save(page,'mine');await until('the box is empty',async()=>!await typing.count()||await typing.inputValue()==='');
  const all=await saved(),texts=box==='comment'?all.map(c=>c.text):all[0].replies.map(r=>r.text);
  assert.deepEqual(texts.filter(text=>/Alpha|Bravo/.test(text)),['Alpha','Bravo']);
});
check('a half-typed request goes along to the words clicked next, and waits while a comment is open',[local],async({page,saved},width)=>{
  await showPanel(page,width,'text');const word=i=>page.locator('.transcript-word').nth(i);
  await word(1).click();await noteText(page).fill('Half a request');await word(3).click();
  assert.equal(await noteText(page).inputValue(),'Half a request');assert.equal(await page.locator('#selectionQuote').textContent(),'word3');
  await openNote(page,width,'mine');assert.equal(await noteText(page).inputValue(),'Mine');
  await word(2).click();assert.equal(await noteText(page).inputValue(),'Half a request');
  await noteText(page).press('Enter');await until('it is saved',async()=>(await saved()).some(c=>c.text==='Half a request'&&c.startMs===2050));
});
const pairBoxes={
  comment:{type:async(page,width,id,text)=>{await showPanel(page,width,'comments');await composer(page).fill(text);},save:page=>composer(page).press('Enter')},
  edit:{type:async(page,width,id,text)=>{await showPanel(page,width,'comments');await (await openBox(page,id,'Edit')).locator('.edit-box').fill(text);},save:(page,id)=>button(card(page,id),'Save').click()},
  reply:{type:async(page,width,id,text)=>{await showPanel(page,width,'comments');await (await openBox(page,id,'Reply')).locator('.edit-box').fill(text);},save:(page,id)=>button(card(page,id).locator('.reply-box'),'Reply').click()},
  labels:{type:async(page,width,id,text)=>{await showPanel(page,width,'comments');await card(page,id).hover();await button(card(page,id),'Labels').click();await button(card(page,id),text).click();},save:(page,id)=>button(card(page,id),'Save').click()},
  note:{type:async(page,width,id,text)=>{await openNote(page,width,id);await noteText(page).fill(text);},save:page=>noteText(page).press('Enter')},
  request:{type:async(page,width,id,text,turn)=>{await showPanel(page,width,'text');await page.locator('.transcript-word').nth(turn).click();await noteText(page).fill(text);},save:page=>noteText(page).press('Enter')},
};
assert.deepEqual(Object.keys(pairBoxes).sort(),[...BOXES].sort());
const onComment=['edit','reply','labels','note'];let pairs=0;
for(const first of BOXES)for(const next of BOXES)for(const id of ['second',...(onComment.includes(first)&&onComment.includes(next)&&(first==='note'||next==='note')?['mine']:[])])for(const [end,how] of [['saved',{}],['failed',{fail:true}],['lost',{lose:true}]]){
  const name=`pair: ${first} ${end}, then ${next} on ${id==='mine'?'the same':'another'} comment`;if(process.env.TYPED_FILTER&&!name.includes(process.env.TYPED_FILTER))continue;
  // Every pair at one width, in turn.
  enqueue({name,mode:local,width:pairs++%2?390:1440,run:async({page,ask,hold,saved},width)=>{
    const texts=[first==='labels'?'Music':'Alpha words',next==='labels'?'SFX':'Bravo words'];
    const count=async text=>(await saved()).reduce((sum,c)=>sum+c.text.includes(text)+(c.labels??[]).includes(text)+c.replies.filter(r=>r.text.includes(text)).length,0);
    const inBoxes=async()=>[await composer(page).inputValue(),...await page.locator('.comment .edit-box').evaluateAll(all=>all.map(n=>n.value)),...await page.locator('.label-options [aria-pressed=true]').allTextContents(),await valueOf(noteText(page))].join('\n');
    const line=await hold(how);await pairBoxes[first].type(page,width,'mine',texts[0],1);await pairBoxes[first].save(page,'mine');await until('the save is sent',()=>line.sent()>0);
    await pairBoxes[next].type(page,width,id,texts[1],3);line.go();await pause(250);
    await ask({videoId:'w'});const there=async()=>await page.locator('#videoTitle').textContent()==='Another video';
    await until('the agent’s video opens or waits',async()=>await wants(page).isVisible()||await there());
    if(await there())assert.equal(await count(texts[1]),1,'The screen changed over words that are not saved');else await button(wants(page),'Open').click();
    await openTitle(page,'Another video');await pause(150);await line.stop();await goTo(page,'v');
    const back=await Promise.all(texts.map(count));
    // Words chosen in the text panel bring back the ones that waited; then everything left is saved.
    await showPanel(page,width,'text');await page.locator('.transcript-word').nth(2).click();
    let seen=await inBoxes();
    if((await noteText(page).inputValue()).trim()){await noteText(page).press('Enter');await until('the request is sent',async()=>!await noteText(page).inputValue());}
    await showPanel(page,width,'comments');seen+=await inBoxes();
    if(await composer(page).inputValue()){await composer(page).press('Enter');await until('the comment is sent',async()=>!await composer(page).inputValue());}
    const saves=page.locator('.comment .edit-row .primary');
    for(let i=0;i<8&&await saves.count();i++){await saves.first().click();await pause(120);seen+=await inBoxes();}
    assert.equal(await saves.count(),0,'Everything can be saved');
    for(const text of texts){
      const times=await count(text);assert.ok(times<=1,`“${text}” is stored ${times} times`);
      assert.ok(back[texts.indexOf(text)]||times||seen.includes(text),`“${text}” is lost`);
      // Two texts for one comment: the person chose the last.
      if(!(id==='mine'&&[first,next].every(box=>box==='edit'||box==='note')))assert.equal(times,1,`“${text}” is not stored`);
    }
  }});
}

await run();
