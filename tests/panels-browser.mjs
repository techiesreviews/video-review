// Movable panels acceptance test (TOOLS-600): dragging by the name, tabs, seams, hiding and showing, Reset, reload,
// keyboard, touch and a phone. Creates synthetic media; never opens real reviews.
import {chromium} from 'playwright';
import {spawn,spawnSync} from 'node:child_process';
import {mkdtemp,writeFile,mkdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import assert from 'node:assert/strict';
import {PYTHON} from './python.mjs';
import {waitForApp} from './local-app.mjs';
import {load} from './serve-web.mjs';

const root=resolve('.'),temp=await mkdtemp(join(tmpdir(),'video-panels-'));
const port=Number(process.env.PANELS_PORT||8897),base=`http://127.0.0.1:${port}`;
const media=join(temp,'panels.mp4'),durationMs=20000;
const encoded=spawnSync('ffmpeg',['-v','error','-y','-f','lavfi','-i','color=c=0x1b1f3b:s=640x360:r=30:d=20','-f','lavfi','-i','sine=frequency=330:sample_rate=48000:duration=20','-c:v','libx264','-preset','ultrafast','-pix_fmt','yuv420p','-c:a','aac','-b:a','64k','-shortest',media],{windowsHide:true,encoding:'utf8'});
assert.equal(encoded.status,0,encoded.stderr);
const words=Array.from({length:60},(_,n)=>({id:'word-'+n,text:n%6===5?'end.':'word',startMs:200+n*300,endMs:400+n*300}));
await writeFile(join(temp,'manifest.json'),JSON.stringify([{id:'panels',title:'Panels test',label:'cut v2',path:media,fps:30,durationMs}]));
await writeFile(join(temp,'comments.json'),JSON.stringify({comments:[{id:'seeded-note',videoId:'panels',author:'you',text:'Seeded note',startMs:3000,endMs:null,status:'open',createdAt:'2026-01-01T00:00:00Z',replies:[]}]}));
await mkdir(join(temp,'transcripts'));
await writeFile(join(temp,'transcripts/panels.json'),JSON.stringify({words,cuts:[],revision:'synthetic-panels'}));
const server=spawn(PYTHON,[join(root,'server.py'),'--port',String(port),'--data-dir',temp],{cwd:root,windowsHide:true,stdio:'ignore'});
let browser;
try{
  await waitForApp(base,{tries:60});
  browser=await chromium.launch({headless:true});
  const errors=[];
  const open=async options=>{
    const page=await (await browser.newContext(options)).newPage();
    page.on('pageerror',error=>errors.push(error.message));
    await page.goto(base);await ready(page);
    return page;
  };
  const ready=async page=>{await page.waitForSelector('.transcript-word');await page.waitForFunction(()=>document.querySelector('video').readyState>=2);};
  /** Answer the question of an empty library in its own dialog, without a reload. */
  const answer=async page=>{
    await page.unroute('**/api/videos');await page.locator('#gateBtn').click();
    await page.locator('#localVideoPath').fill(media);await page.locator('#localVideoConfirm').click();
    await ready(page);assert.equal(await page.locator('#gate').isVisible(),false);
  };
  const panel=key=>`.panel[data-panel=${key}]`,tab=key=>`.panel[data-on] .panel-tab[data-tab=${key}]`;
  /** Where a panel is once it has stopped moving. */
  const settled=async(page,selector)=>{
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
    await page.evaluate(()=>Promise.allSettled(document.querySelector('#dock').getAnimations({subtree:true}).map(motion=>motion.finished)));
    return page.locator(selector).boundingBox();
  };
  const box=(page,key)=>settled(page,panel(key));
  const near=(a,b,message)=>assert.ok(Math.abs(a-b)<=2,`${message} (${a} and ${b})`);
  const onScreen=async page=>{await settled(page,'#dock');return page.locator('.panel[data-on]').evaluateAll(list=>list.map(item=>item.dataset.panel));};
  /** Drag a panel by its name to a place given as shares of another panel; `before` runs just before letting go. */
  const drag=async(page,key,to,atX,atY,before)=>{
    const from=await settled(page,tab(key)),target=await box(page,to);
    await page.mouse.move(from.x+from.width/2,from.y+from.height/2);await page.mouse.down();
    await page.mouse.move(from.x+from.width/2+12,from.y+from.height/2+12);
    await page.mouse.move(target.x+target.width*atX,target.y+target.height*atY,{steps:5});
    if(before)await before();
    await page.mouse.up();
  };
  /** The panels on screen fill the dock exactly: no gaps and nothing on top of each other. */
  const fills=async(page,message)=>{
    const dock=await settled(page,'#dock'),keys=await onScreen(page);
    let area=0;
    for(const key of keys){const b=await box(page,key);area+=b.width*b.height;}
    assert.ok(Math.abs(area/(dock.width*dock.height)-1)<.002,`${message} (${area} of ${dock.width*dock.height})`);
  };

  const page=await open({viewport:{width:1440,height:900}});

  // The first layout: comments as a side panel, the rest above each other. Nothing to reset yet.
  assert.deepEqual(await onScreen(page),['video','timeline','text','comments']);await fills(page,'The four panels fill the window.');
  const first={video:await box(page,'video'),timeline:await box(page,'timeline'),text:await box(page,'text'),comments:await box(page,'comments')};
  near(first.video.y+first.video.height,first.timeline.y,'The timeline is right under the video.');near(first.timeline.y+first.timeline.height,first.text.y,'The text is right under the timeline.');
  near(first.comments.x+first.comments.width,1440,'The comments are on the right.');near(first.comments.height,854,'The comments take the full height.');
  assert.equal(await page.locator('#resetLayout').isDisabled(),true);assert.equal(await page.locator('#libraryLabel').innerText(),'cut v2');
  for(const id of ['#play','#waveformToggle','#settingsBtn','#seek']){const b=await page.locator(id).boundingBox(),t=first.timeline;assert.ok(b.y>=t.y&&b.y+b.height<=t.y+t.height&&b.x+b.width<=t.x+t.width,id+' fits in the timeline panel.');}

  // The video keeps playing while its panel and others move.
  await page.locator('#play').click();await page.waitForFunction(()=>document.querySelector('video').currentTime>.2);
  // Dropped on the middle of a panel: tabs. The preview covers the place where it lands.
  await drag(page,'comments','text',.5,.5,async()=>{
    const hint=await settled(page,'.drop-place'),text=await box(page,'text');
    assert.equal(await page.locator('.drop-place').isVisible(),true,'A preview shows the place.');near(hint.width,1440,'The preview shows the final size, with the others moved over.');near(hint.y,text.y,'The preview lies where the tabs will be.');
    assert.equal(await page.locator('.panel-ghost').innerText(),'Comments');
  });
  assert.deepEqual(await onScreen(page),['video','timeline','comments']);await fills(page,'The others take the free room.');
  assert.deepEqual(await page.locator(panel('comments')+' .panel-tab').allInnerTexts(),['Text','Comments']);
  assert.equal(await page.locator('.drop-place').isVisible(),false);assert.equal(await page.locator('.panel-ghost').isVisible(),false);
  await page.locator(tab('text')).click();assert.deepEqual(await onScreen(page),['video','timeline','text'],'A click on a name brings that tab to the front.');
  assert.equal(await page.locator('video').evaluate(v=>!v.paused&&v.currentTime>.2),true,'Moving panels does not stop the video.');
  await page.locator('#play').click();

  // Dropped on an edge of a panel: beside it, half the room each.
  await drag(page,'text','video',.04,.5);await fills(page,'Still no gaps after dropping beside the video.');
  {const text=await box(page,'text'),video=await box(page,'video');near(text.x+text.width,video.x,'The text is left of the video.');near(text.width,video.width,'They share the room.');near(text.y,video.y,'They start at the same height.');}
  // Dropped at the edge of the window: that whole side.
  await drag(page,'comments','text',0,.6);
  {const comments=await box(page,'comments');near(comments.x,0,'The comments take the left side.');near(comments.height,854,'From top to bottom.');}
  // Escape while dragging, and letting go outside the panels, change nothing.
  const before=await page.evaluate(()=>localStorage.getItem('techies-review-panels'));
  await drag(page,'text','timeline',.5,.5,()=>page.keyboard.press('Escape'));
  {const from=await settled(page,tab('text'));await page.mouse.move(from.x+9,from.y+9);await page.mouse.down();await page.mouse.move(600,300,{steps:3});await page.mouse.move(600,10);assert.equal(await page.locator('.drop-place').isVisible(),false);await page.mouse.up();}
  assert.equal(await page.evaluate(()=>localStorage.getItem('techies-review-panels')),before,'Escape and a drop outside leave the layout alone.');

  // Reset: back to the first layout, and it stays after a reload.
  await page.locator('#resetLayout').click();
  for(const key of Object.keys(first))assert.deepEqual(await box(page,key),first[key],'Reset puts '+key+' back.');
  assert.equal(await page.locator('#resetLayout').isDisabled(),true);

  // The line between two panels: drag it, or use the arrow keys; only its two sides change.
  const line='.seam[data-dir=row]';
  {const seam=await settled(page,line);await page.mouse.move(seam.x,seam.y+300);await page.mouse.down();await page.mouse.move(seam.x-200,seam.y+320,{steps:6});await page.mouse.up();}
  {const comments=await box(page,'comments');near(comments.width,first.comments.width+200,'Dragging the line makes the comments wider.');}
  assert.equal(await page.locator('#resetLayout').isDisabled(),false);
  await page.locator(line).focus();await page.keyboard.press('ArrowRight');
  near((await box(page,'comments')).width,first.comments.width+200-Math.round(.02*1440),'An arrow key moves the line a little.');
  {const seam=await settled(page,line);await page.mouse.move(seam.x,seam.y+300);await page.mouse.down();await page.mouse.move(1439,seam.y+300,{steps:6});await page.mouse.up();near((await box(page,'comments')).width,120,'A panel keeps a least size.');}
  const wide=await box(page,'comments');
  await page.reload();await ready(page);assert.deepEqual(await box(page,'comments'),wide,'The sizes are remembered after a reload.');
  await page.locator('#resetLayout').click();

  // Hiding with the cross: the side panel slides away, the others make room, and the menu brings it back where it was.
  await page.locator(panel('comments')).hover();await page.locator(panel('comments')+' .panel-close').click();
  assert.deepEqual(await onScreen(page),['video','timeline','text']);await fills(page,'The others fill the window.');
  near((await box(page,'comments')).x,1440,'The side panel waits outside the window.');
  assert.equal(await page.evaluate(()=>document.activeElement.id),'panelsBtn','The focus goes to the menu that brings it back.');
  await page.reload();await ready(page);assert.deepEqual(await onScreen(page),['video','timeline','text'],'A hidden panel stays hidden after a reload.');
  await page.locator('#panelsBtn').click();
  assert.deepEqual(await page.locator('#panelsMenu [role=menuitemcheckbox]').evaluateAll(list=>list.map(item=>[item.textContent,item.getAttribute('aria-checked')])),[['Video','true'],['Timeline','true'],['Text','true'],['Comments','false']]);
  await page.locator('#panelsMenu button',{hasText:'Comments'}).click();assert.deepEqual(await box(page,'comments'),first.comments,'It comes back where it was.');
  // The last panel cannot be hidden.
  for(const name of ['Video','Timeline','Text']){if(!await page.locator('#panelsMenu').isVisible())await page.locator('#panelsBtn').click();await page.locator('#panelsMenu button',{hasText:name}).click();}
  assert.deepEqual(await onScreen(page),['comments']);assert.equal(await page.locator(panel('comments')+' .panel-close').isVisible(),false);await fills(page,'One panel fills the window.');
  if(!await page.locator('#panelsMenu').isVisible())await page.locator('#panelsBtn').click();await page.locator('#panelsMenu button',{hasText:'Comments'}).click({force:true});assert.deepEqual(await onScreen(page),['comments'],'The last panel stays.');
  await page.keyboard.press('Escape');await page.locator('#resetLayout').click();

  // The top bar stays on top and reachable in every layout.
  for(const id of ['#libraryBtn','#panelsBtn','#resetLayout','#libraryLabel','#moreBtn']){const hit=await page.locator(id).evaluate(node=>{const b=node.getBoundingClientRect(),at=document.elementFromPoint(b.x+b.width/2,b.y+b.height/2);return node===at||node.contains(at);});assert.equal(hit,true,id+' is on top.');}

  // Keyboard: the menu, the names and the tabs work without a mouse.
  await page.locator('#panelsBtn').focus();await page.keyboard.press('Enter');await page.keyboard.press('ArrowDown');
  assert.equal(await page.evaluate(()=>document.activeElement.closest('#panelsMenu')!==null),true,'The arrow keys go into the menu.');
  await page.keyboard.press('Escape');assert.equal(await page.evaluate(()=>document.activeElement.id),'panelsBtn');
  await page.locator(tab('comments')).focus();await page.keyboard.press('Shift+ArrowLeft');
  assert.equal(await page.locator('.panel[data-on] .panel-tabs.several .panel-tab').count(),2,'Shift and an arrow put it in the tabs of its neighbour.');
  assert.equal(await page.evaluate(()=>document.activeElement.dataset.tab),'comments','The focus stays on the moved panel.');
  await settled(page,'#dock'); // Nobody is faster than the movement; a panel that is fully hidden must still take the focus.
  await page.keyboard.press('ArrowLeft');assert.notEqual(await page.evaluate(()=>document.activeElement.dataset.tab),'comments','An arrow goes to the other tab.');
  assert.equal(await page.locator('video').evaluate(v=>v.paused),true);
  await page.locator('#resetLayout').click();

  // Transcript keys work, also right after a panel moved, and do nothing while the text is off screen.
  await page.locator('.transcript-word').nth(4).click();await drag(page,'comments','video',.04,.5);
  await page.keyboard.press('Delete');await page.waitForFunction(()=>document.querySelectorAll('.transcript-word.removed-word').length===1);
  await page.keyboard.press('Control+z');await page.waitForFunction(()=>!document.querySelector('.transcript-word.removed-word'));
  await page.locator('.transcript-word').nth(8).click();await page.locator('#panelsBtn').click();await page.locator('#panelsMenu button',{hasText:'Text'}).click();
  await page.evaluate(()=>document.activeElement.blur());await page.keyboard.press('Delete');
  await page.waitForTimeout(300); // Fixed wait: nothing may happen here, so there is nothing to wait for.
  assert.equal(await page.locator('.transcript-word.removed-word').count(),0,'Delete does not cut words nobody can see.');
  assert.equal(await page.locator('#transcriptSelection').isVisible(),false,'The edit bar leaves with the text.');

  // Ctrl+Z does not bring back a cut nobody can see either; with the text on screen it does.
  await page.locator('#resetLayout').click();await settled(page,'#dock');
  await page.locator('.transcript-word').nth(8).click();await page.keyboard.press('Delete');await page.waitForFunction(()=>document.querySelectorAll('.transcript-word.removed-word').length===1);
  await page.locator('#panelsBtn').click();await page.locator('#panelsMenu button',{hasText:'Text'}).click();await page.keyboard.press('Escape');
  await page.evaluate(()=>document.activeElement.blur());await page.keyboard.press('Control+z');
  await page.waitForTimeout(300); // Fixed wait: nothing may happen here, so there is nothing to wait for.
  assert.equal(await page.locator('.transcript-word.removed-word').count(),1,'Ctrl+Z leaves a cut in hidden text alone.');
  await page.locator('#resetLayout').click();await page.evaluate(()=>document.activeElement.blur());await page.keyboard.press('Control+z');await page.waitForFunction(()=>!document.querySelector('.transcript-word.removed-word'));

  // C brings the comments on screen, from hidden and from behind another tab.
  await page.locator(panel('comments')).hover();await page.locator(panel('comments')+' .panel-close').click();await settled(page,'#dock');
  await page.evaluate(()=>document.activeElement.blur());await page.keyboard.press('c');
  assert.ok((await onScreen(page)).includes('comments'));assert.equal(await page.evaluate(()=>document.activeElement.id),'noteText');
  await page.locator('#noteText').fill('Written after the panel came back');await page.locator('#saveNote').click();await page.waitForFunction(()=>document.querySelector('#sidePanel').textContent.includes('Written after the panel came back'));

  // Motion is off for people who asked for less.
  await page.emulateMedia({reducedMotion:'reduce'});assert.equal(await page.locator(panel('video')).evaluate(node=>getComputedStyle(node).transitionDuration),'0s');

  // A broken saved layout gives the first layout.
  await page.evaluate(()=>localStorage.setItem('techies-review-panels','{"wide":{"root":{"tabs":["video"]}}}'));await page.reload();await ready(page);
  assert.deepEqual(await box(page,'comments'),first.comments);

  // A phone: its own first layout, the cross always there, dragging by touch, nothing wider than the screen.
  const phone=await open({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
  assert.deepEqual(await onScreen(phone),['video','timeline','text']);await fills(phone,'The panels fill the phone.');
  assert.equal(await phone.evaluate(()=>document.documentElement.scrollWidth),390);
  assert.equal(await phone.locator(panel('video')+' .panel-close').evaluate(node=>getComputedStyle(node).opacity!=='0'),true,'Without a mouse the cross is always in sight.');
  for(const id of ['#libraryBtn','#panelsBtn','#resetLayout','#libraryLabel','#moreBtn']){const b=await phone.locator(id).boundingBox();assert.ok(b&&b.x>=0&&b.x+b.width<=390,id+' is on the phone screen.');}
  // With an agent connected the top bar keeps the video's name readable, and the agent button keeps its words for a screen reader.
  await phone.evaluate(()=>{const button=document.querySelector('#agentBtn');button.hidden=false;button.className='ghost live';document.querySelector('#agentLabel').textContent='Claude connected';document.querySelector('#addVideo').hidden=false;});
  {const name=await phone.locator('#videoTitle').boundingBox(),agent=await phone.locator('#agentBtn').boundingBox();assert.ok(name.width>=60,`The video's name has ${Math.round(name.width)} px on a phone.`);assert.ok(agent.width<=40&&agent.x+agent.width<=390);}
  assert.equal(await phone.getByRole('button',{name:'Claude connected'}).count(),1);
  await phone.locator(tab('comments')).tap();assert.deepEqual(await onScreen(phone),['video','timeline','comments']);
  const touch=await phone.context().newCDPSession(phone),point=(type,x,y)=>touch.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{x,y}]});
  {const from=await settled(phone,tab('comments')),to=await box(phone,'video'),x=from.x+from.width/2,y=from.y+from.height/2;
    await point('touchStart',x,y);await point('touchMove',x,y-20);await point('touchMove',to.x+to.width/2,to.y+to.height*.6);await point('touchMove',to.x+to.width/2,to.y+to.height*.5);
    assert.equal(await phone.locator('.drop-place').isVisible(),true,'The preview follows a finger too.');await point('touchEnd');}
  assert.deepEqual(await phone.locator('.panel[data-on] .panel-tabs.several .panel-tab').allInnerTexts(),['Video','Comments']);
  {const seam=await settled(phone,'.seam[aria-label="Resize Comments and Timeline"]'),first=await box(phone,'comments');await point('touchStart',200,seam.y);await point('touchMove',200,seam.y+30);await point('touchMove',200,seam.y+60);await point('touchEnd');near((await box(phone,'comments')).height,first.height+60,'A finger moves the line.');}
  await phone.locator('#resetLayout').tap();assert.deepEqual(await onScreen(phone),['video','timeline','text']);
  // The phone and the desktop keep their own layout.
  await phone.setViewportSize({width:1200,height:800});assert.deepEqual(await onScreen(phone),['video','timeline','text','comments']);

  /** Every given control lies on the screen and a press in its middle lands on it. */
  const reachable=async(page,selectors,message,end=Infinity)=>{
    for(const selector of selectors){
      await page.locator(selector).scrollIntoViewIfNeeded();
      const seen=await page.locator(selector).evaluate(node=>{const b=node.getBoundingClientRect(),at=document.elementFromPoint(b.x+b.width/2,b.y+b.height/2);return {whole:b.width>0&&b.height>0&&b.x>=0&&b.y>=0&&b.right<=innerWidth&&b.bottom<=innerHeight,hit:node===at||node.contains(at),height:b.height,bottom:b.bottom};});
      assert.ok(seen.whole&&seen.hit&&seen.bottom<=end,`${selector} ${message} ${JSON.stringify(seen)}`);
    }
  };
  /** How much of the big Play button a finger gets. */
  const playRoom=page=>page.locator('#bigPlay').evaluate(button=>{
    const b=button.getBoundingClientRect(),x=b.x+b.width/2,y=b.y+b.height/2,hit=(x,y)=>button.contains(document.elementFromPoint(x,y));
    let wide=0,high=0;
    for(let d=-60;d<60;d++){if(hit(x+d+.5,y))wide++;if(hit(x,y+d+.5))high++;}
    return {wide,high};
  });
  /** On a touch screen every line has a place where a finger gets 44 px of it, and no control near a line loses its press. */
  const touchLines=async(page,message)=>{
    await settled(page,'#dock');
    const {lines,lost}=await page.evaluate(()=>{
      const at=(x,y)=>document.elementFromPoint(x,y),lines={},lost=[];
      for(const line of document.querySelectorAll('.seam')){
        const b=line.getBoundingClientRect(),row=line.dataset.dir==='row';let long=0,best=0;
        for(let along=2;along<(row?b.height:b.width);along+=4){
          let across=0;for(let d=-50;d<=50;d++)if(at(row?b.x+d:b.x+along,row?b.y+along:b.y+d)===line)across++;
          long=across>=44?long+4:0;best=Math.max(best,long);
        }
        lines[line.getAttribute('aria-label')]=best;
      }
      for(const control of document.querySelectorAll('.panel[data-on] :is(button,input,select,label,[tabindex="0"]):not(.transcript-text)')){
        const b=control.getBoundingClientRect(),p=control.closest('.panel').getBoundingClientRect();
        const left=Math.max(b.left,p.left),right=Math.min(b.right,p.right),top=Math.max(b.top,p.top),end=b.bottom>p.bottom?p.bottom-4:b.bottom; // Scrolled half out of sight: the line has the last 4 px.
        if(right-left<4||end-top<4||getComputedStyle(control).visibility==='hidden')continue;
        const x=(left+right)/2,y=(top+end)/2;
        if([[x,y],[left+2,y],[right-2,y],[x,top+2],[x,end-2]].some(place=>at(...place)?.matches('.seam')))lost.push(control.id||control.className);
      }
      return {lines,lost};
    });
    assert.ok(Object.keys(lines).length);
    for(const [name,long] of Object.entries(lines))assert.ok(long>=44,`${message}: ${name} has a place of 44 by 44 px for a finger (${long}).`);
    assert.deepEqual(lost,[],`${message}: the lines leave the controls near them alone.`);
  };
  const selectedWord=page=>page.locator('.transcript-word.selected').first().boundingBox();

  // Touch: the lines on the first phone layout, with two panels beside each other, and on a tablet.
  await phone.setViewportSize({width:390,height:844});await touchLines(phone,'Phone');
  await phone.locator(tab('comments')).focus();await phone.keyboard.press('Shift+ArrowLeft');
  assert.deepEqual(await onScreen(phone),['video','timeline','text','comments']);await touchLines(phone,'Two panels beside each other');
  {const before=await box(phone,'text'),line=await settled(phone,'.seam[data-dir=row]'),y=line.y+line.height-30;
    await point('touchStart',line.x-18,y);await point('touchMove',line.x-30,y);await point('touchMove',line.x-48,y);await point('touchEnd');
    assert.notEqual((await box(phone,'text')).width,before.width,'A finger 18 px beside a line takes it.');}
  await phone.setViewportSize({width:1024,height:768});await touchLines(phone,'Tablet');
  // Panels at their least width and height: every line keeps its own place, also where an upright and a flat one meet.
  {const one=(...tabs)=>({tabs,active:tabs[0]}),split=(dir,share,...children)=>({dir,sizes:[1-share,share],children});
    const pair=dir=>split(dir,.5,one('timeline'),one('comments')),least=.0001;
    for(const [name,root] of Object.entries({
      'A thin column on the right':split('row',least,one('text','video'),pair('col')),
      'A thin column on the left':split('row',1-least,pair('col'),one('text','video')),
      'Half a column':split('row',.5,one('text','video'),pair('col')),
      'A low row at the end':split('col',least,one('text','video'),pair('row')),
      'A low row at the start':split('col',1-least,pair('row'),one('text','video')),
      'Two by two':split('col',.5,split('row',.5,one('video'),one('text')),pair('row')),
      'Low rows of two':split('col',least,split('row',.5,one('text'),one('timeline')),split('row',.5,one('video'),one('comments'))),
      'Two names under a line in a thin column':split('row',least,one('video'),split('col',.5,one('timeline'),one('text','comments'))),
      'Two names under a line in a thin column on the left':split('row',1-least,split('col',.5,one('timeline'),one('text','comments')),one('video')),
      'Three in a low row':split('col',least,one('text'),{dir:'row',sizes:[126,129,120],children:[one('video'),one('timeline'),one('comments')]}),
    }))for(const [width,height] of [[375,812],[390,844],[1024,768]]){
      const tight=await open({viewport:{width,height},hasTouch:true,isMobile:true});
      await tight.evaluate(root=>localStorage.setItem('techies-review-panels',JSON.stringify({wide:{root,hidden:[]},narrow:{root,hidden:[]}})),root);
      await tight.reload();await ready(tight);await touchLines(tight,`${name} at ${width}`);
      const names=await tight.locator('.panel[data-on] .panel-tab').evaluateAll(tabs=>tabs.map(tab=>Math.round(tab.getBoundingClientRect().width)));
      assert.ok(Math.min(...names)>=44,`${name} at ${width}: every name is 44 px wide for a finger (${names}).`);await tight.context().close();
    }}
  // A tap while the panels slide reaches the name under the finger, not a line that passes over it.
  {const quick=await open({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
    await settled(quick,'#dock');
    const seen=await quick.evaluate(async()=>{
      const slow=()=>document.querySelector('#dock').getAnimations({subtree:true}).forEach(motion=>motion.pause()),next=()=>new Promise(requestAnimationFrame);
      document.querySelector('[data-panel=video] .panel-close').click();await next();slow();
      const panels=document.querySelector('#dock').getAnimations({subtree:true}).filter(({effect})=>effect.target.matches('.panel')),taken=[];let looked=0;
      for(let time=10;time<240;time+=10){
        for(const motion of panels)motion.currentTime=time;
        await next();
        for(const line of document.querySelectorAll('.seam')){const b=line.getBoundingClientRect();for(let y=b.y-4;y<b.y+44;y+=4)for(const x of [20,100,200,370]){looked++;if(document.elementFromPoint(x,y)?.matches('.seam'))taken.push([time,x,y]);}}
      }
      const name=document.querySelector('.panel[data-on] [data-tab=comments]').getBoundingClientRect();
      return {taken,looked,moving:panels.length,x:name.x+name.width/2,y:name.y+name.height/2};
    });
    assert.ok(seen.moving>0&&seen.looked>0);assert.deepEqual(seen.taken,[],'No line takes a finger while the panels slide.');
    await quick.touchscreen.tap(seen.x,seen.y);
    await quick.evaluate(()=>document.querySelector('#dock').getAnimations({subtree:true}).forEach(motion=>motion.play()));
    assert.deepEqual(await onScreen(quick),['timeline','comments'],'The panel whose name was tapped opens.');
    await touchLines(quick,'After the slide');await quick.context().close();}
  // Halfway from one name to another, the panel that goes lies behind the one that comes: a finger reaches what it sees.
  {const swap=await open({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
    for(const [from,to] of [['comments','text'],['text','comments']]){
      for(const name of [from,to]){
        await settled(swap,'#dock');
        if(!(await onScreen(swap)).includes(name))await swap.locator(`.panel[data-on] [data-tab=${name}]`).tap();
        if(name===from)assert.ok((await onScreen(swap)).includes(from));
      }
      const seen=await swap.evaluate(async([from,to])=>{
        const leaving=document.querySelector(`[data-panel=${from}]`),motions=leaving.getAnimations();
        for(const motion of motions){motion.pause();motion.currentTime=120;}
        await new Promise(requestAnimationFrame);
        const b=document.querySelector(`[data-panel=${to}]`).getBoundingClientRect(),hits=[];
        for(let y=b.y+60;y<b.bottom-8;y+=12)for(let x=b.x+30;x<b.right-30;x+=30)hits.push(document.elementFromPoint(x,y)?.closest('.panel')?.dataset.panel);
        const state={going:motions.length,visible:getComputedStyle(leaving).visibility,hits:[...new Set(hits)]};
        for(const motion of motions)motion.play();
        return state;
      },[from,to]);
      assert.deepEqual(seen,{going:1,visible:'visible',hits:[to]},`Halfway from ${from} to ${to}, a finger reaches ${to}.`);
    }
    await swap.context().close();}

  // Video at its least height, and then the page has no recording: the question gets the room it needs, until it is answered.
  for(const width of [390,320]){
    const asks=await open({viewport:{width,height:844},hasTouch:true,isMobile:true});
    const line=asks.locator('.seam[aria-label="Resize Video and Timeline"]');await line.focus();
    for(let press=0;press<40;press++)await asks.keyboard.press('ArrowUp');
    assert.equal((await box(asks,'video')).height,88);
    await asks.route('**/api/videos',route=>route.fulfill({json:[]}));await asks.reload();await asks.waitForFunction(()=>!document.querySelector('#gate').hidden);
    await settled(asks,'#dock');await reachable(asks,['#gateTitle','#gateText','#gateBtn'],`is in sight with Video at its least height, ${width} px wide.`);
    const text=await asks.locator('.gate-text').evaluate(node=>({all:node.scrollHeight,seen:node.clientHeight}));assert.ok(text.seen>=text.all,`The whole question is in sight at ${width}.`);
    // A long name without spaces, and names in other scripts: all of it can be read, and the button stays.
    for(const name of ['final_render_of_the_settings_walkthrough_with_the_new_intro_and_outro_'.repeat(3)+'.mp4','مراجعة_النسخة_النهائية_من_الفيديو_'.repeat(5)+'.mp4','最終版のとても長いバージョン名'.repeat(8)+'.mp4']){
      const read=await asks.evaluate(file=>{
        const words=document.querySelector('#gateText'),room=document.querySelector('.gate-text');
        words.textContent=`Choose ${file} once. This browser will remember the review copy for next time.`;document.querySelector('#gateBtn').textContent=`Choose ${file}…`;
        const seen=room.getBoundingClientRect(),range=document.createRange();range.selectNodeContents(words);
        const lines=[...range.getClientRects()],ends=[0,room.scrollHeight].map(top=>{room.scrollTop=top;const all=[...range.getClientRects()];return [Math.min(...all.map(b=>b.top)),Math.max(...all.map(b=>b.bottom))];});
        return {inside:lines.every(b=>b.left>=seen.left-1&&b.right<=seen.right+1),last:ends[1][1]<=seen.bottom+1,wide:room.scrollWidth<=room.clientWidth,high:seen.height};
      },name);
      assert.ok(read.inside&&read.last&&read.wide&&read.high>=60,`The whole name can be read at ${width}: ${name.slice(0,20)} ${JSON.stringify(read)}`);
      await reachable(asks,['#gateBtn'],`stays with a long name at ${width}.`);
    }
    // Moving another line while the question is open does not save the height Video has for it.
    const other=asks.locator('.seam[aria-label="Resize Timeline and Text"]'),timeline=await box(asks,'timeline');await other.focus();
    for(let press=0;press<3;press++)await asks.keyboard.press('ArrowDown');
    assert.ok((await box(asks,'timeline')).height>timeline.height);assert.ok((await box(asks,'video')).height>=260);
    await asks.locator('#gateBtn').tap();assert.equal(await asks.locator('#localVideoDialog').isVisible(),true);
    await asks.unroute('**/api/videos');await asks.reload();await ready(asks);
    assert.equal((await box(asks,'video')).height,88,'Video gets its own height back.');
    // There a finger still gets 44 by 44 px of the big Play button, and a tap plays the recording.
    const play=await playRoom(asks);
    assert.ok(play.wide>=44&&play.high>=44,`Play is large enough for a finger at Video's least height ${JSON.stringify(play)}.`);
    await asks.locator('#bigPlay').tap();await asks.waitForFunction(()=>document.querySelector('video').currentTime>.1);
    await asks.close();
  }

  // A phone on its side with a question open: Timeline and Text stay usable, and the question scrolls.
  {const low=await open({viewport:{width:568,height:320},hasTouch:true,isMobile:true});
    await low.route('**/api/videos',route=>route.fulfill({json:[]}));await low.reload();await low.waitForFunction(()=>!document.querySelector('#gate').hidden);
    await settled(low,'#dock');
    for(const name of ['timeline','text']){const {height}=await box(low,name);assert.ok(height>=72,`${name} keeps ${height} px beside a question on a low screen.`);}
    await reachable(low,['#gateBtn'],'is whole on a low screen.');
    const room=await low.locator('.gate-text').evaluate(node=>{node.scrollTop=node.scrollHeight;const seen=node.getBoundingClientRect(),end=document.querySelector('#gateText').getBoundingClientRect();return {high:seen.height,last:end.bottom<=seen.bottom+1};});
    assert.ok(room.high>=40&&room.last,`The question can be read to its end on a low screen ${JSON.stringify(room)}.`);
    await low.locator('#gateBtn').tap();assert.equal(await low.locator('#localVideoDialog').isVisible(),true);await low.context().close();}

  // A phone on its side with all four panels above each other: the question gets the whole dock, the user can still open
  // another panel and come back, and every panel is where it was once the question is answered.
  // With Video hidden the question brings it up, and it is hidden again after that.
  for(const hidden of [[],['video']]){
    const four={root:{dir:'col',sizes:[1,1,1,1],children:['video','timeline','text','comments'].map(key=>({tabs:[key],active:key}))},hidden};
    const low=await open({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
    await low.evaluate(four=>localStorage.setItem('techies-review-panels',JSON.stringify({wide:four,narrow:four})),four);
    await low.route('**/api/videos',route=>route.fulfill({json:[]}));await low.reload();await low.waitForFunction(()=>!document.querySelector('#gate').hidden);
    assert.deepEqual(await onScreen(low),four.root.children.map(({active})=>active));
    const focused=()=>low.evaluate(()=>document.activeElement.id||document.activeElement.dataset.tab);
    // Without a video the comment box takes no focus. The Open filter in the same panel does.
    const filter=low.locator('[data-filter=open]');await filter.focus();
    assert.ok(await filter.evaluate(node=>node===document.activeElement),'The Open filter in Comments has the focus.');
    await low.setViewportSize({width:568,height:320});
    const whole=async message=>{
      assert.deepEqual(await onScreen(low),['video'],message);await reachable(low,['#gateTitle','#gateText','#gateBtn'],message);
      assert.equal((await low.locator('#gateBtn').boundingBox()).height,44);
      assert.ok(await low.locator('.gate-text').evaluate(node=>node.scrollHeight<=node.clientHeight),`${message} Every word is in sight.`);
    };
    const choose=async name=>{await low.locator('#panelsBtn').tap();await low.locator('#panelsMenu button',{hasText:name}).tap();await low.keyboard.press('Escape');};
    await whole('The question has the whole dock.');
    assert.equal(await focused(),'video','Comments went away while it had the focus: the question has it now.');
    await choose('Comments');assert.deepEqual(await onScreen(low),['video','timeline','text','comments'],'Another panel can be opened.');
    await low.locator(tab('video')).tap();await whole('A tap on its name gives the question the whole dock again.');
    await low.setViewportSize({width:390,height:844});
    assert.deepEqual(await onScreen(low),['video','timeline','text','comments'],'Upright there is room for all four.');
    await reachable(low,['#gateBtn'],'is whole among four panels on an upright phone.');
    await low.locator('#panelsBtn').focus();
    await low.setViewportSize({width:568,height:320});await whole('On its side again.');
    assert.equal(await focused(),'panelsBtn','A focus outside the panels stays where it is.');
    await answer(low);
    const asBefore=async message=>assert.deepEqual(await onScreen(low),['video','timeline','text','comments'].filter(key=>!hidden.includes(key)),message);
    await asBefore('Every panel is as it was at once when there is a video.');
    // Four names and three panels leave Video no more on the lowest screen; from 360 px Play is whole again.
    if(!hidden.length)for(const [height,high] of [[360,44],[320,35]]){
      await low.setViewportSize({width:568,height});await settled(low,'#dock');
      const play=await playRoom(low);assert.ok(play.wide>=high&&play.high>=high,`Play on a screen ${height} px high ${JSON.stringify(play)}.`);
    }
    assert.deepEqual(await low.evaluate(()=>JSON.parse(localStorage.getItem('techies-review-panels')).narrow),four,'The saved layout is the same.');
    await low.reload();await ready(low);await asBefore('And after a reload.');
    await low.context().close();
  }

  // On that phone Comments can go beside Text while the question is open, with a finger and with the keyboard.
  for(const by of ['finger','keyboard']){
    const low=await open({viewport:{width:568,height:320},hasTouch:true,isMobile:true});
    await low.route('**/api/videos',route=>route.fulfill({json:[]}));await low.reload();await low.waitForFunction(()=>!document.querySelector('#gate').hidden);
    await settled(low,'#dock');
    if(by==='keyboard'){await low.locator(tab('comments')).focus();await low.keyboard.press('Shift+ArrowRight');}
    else{
      const touch=await low.context().newCDPSession(low),name=await low.locator(tab('comments')).boundingBox(),text=await box(low,'text');
      const point=(type,x,y)=>touch.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{x,y}]});
      const x=name.x+name.width/2,y=name.y+name.height/2,to=[text.x+text.width-30,text.y+text.height/2];
      await point('touchStart',x,y);await point('touchMove',x+20,y);await point('touchMove',...to);await point('touchMove',to[0]+1,to[1]);await point('touchEnd');
    }
    assert.deepEqual(await onScreen(low),['video','timeline','text','comments'],`Comments stands beside Text, with the ${by}.`);
    const [text,comments]=[await box(low,'text'),await box(low,'comments')];
    assert.equal(text.y,comments.y);assert.ok(comments.x>text.x);
    await reachable(low,['#gateBtn'],`is whole after the move with the ${by}.`);
    await low.context().close();
  }

  // Comments along the whole side, and then Video is made too narrow for the question: it gets the whole dock once the line
  // is let go, and the line has moved once the question is answered.
  for(const by of ['finger','keyboard']){
    const side={root:{dir:'row',sizes:[398,170],children:[
      {dir:'col',sizes:[1,1,1],children:['video','timeline','text'].map(key=>({tabs:[key],active:key}))},{tabs:['comments'],active:'comments'}]},hidden:[]};
    const low=await open({viewport:{width:568,height:320},hasTouch:true,isMobile:true});
    await low.evaluate(side=>localStorage.setItem('techies-review-panels',JSON.stringify({wide:side,narrow:side})),side);
    // A file of another length asks with one button; an empty library has two, and those get the whole dock from the start.
    await low.route('**/api/videos',async route=>{
      const list=await (await route.fetch()).json();
      await route.fulfill({json:list.map(video=>({...video,durationMs:video.durationMs*2}))});
    });
    await low.reload();await low.waitForFunction(()=>!document.querySelector('#gate').hidden);
    assert.equal((await box(low,'video')).width,398);await reachable(low,['#gateBtn'],'is whole beside Comments.');
    const seam=low.locator('.seam[data-dir=row]');
    if(by==='keyboard'){await seam.focus();await low.keyboard.press('Shift+ArrowLeft');}
    else{
      const touch=await low.context().newCDPSession(low),line=await settled(low,'.seam[data-dir=row]'),y=line.y+line.height/2;
      const point=(type,x)=>touch.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{x,y}]});
      await point('touchStart',line.x);await point('touchMove',line.x-30);await point('touchMove',line.x-66);
      assert.deepEqual(await onScreen(low),['video','timeline','text','comments'],'The line stays under the finger.');await point('touchEnd');
    }
    assert.deepEqual(await onScreen(low),['video'],`A narrow question gets the whole dock, with the ${by}.`);
    await reachable(low,['#gateTitle','#gateText','#gateBtn'],`can be reached after the ${by}.`);
    assert.ok(await low.locator('.gate-text').evaluate(node=>node.scrollHeight<=node.clientHeight),'Every word is in sight.');
    if(by==='keyboard')assert.equal(await low.evaluate(()=>document.activeElement.dataset.tab),'video','The focus goes to the panel that stays.');
    await low.unroute('**/api/videos');await low.reload();await ready(low);
    assert.equal((await box(low,'video')).width,by==='finger'?332:341,'Answered: the line is where it was let go.');
    assert.deepEqual(await onScreen(low),['video','timeline','text','comments']);await low.context().close();
  }

  // Video along the side of an upright phone, too narrow for the words on the button: from the start, and by a line that is
  // let go there. The question gets the whole dock, and Video is back along the side once it is answered.
  for(const [question,wide] of [['empty',120],['empty',250],['cut',120],['cut',250]]){
    const side={root:{dir:'row',sizes:[wide,390-wide],children:[{tabs:['video'],active:'video'},
      {dir:'col',sizes:[1,1],children:[{tabs:['timeline'],active:'timeline'},{tabs:['text','comments'],active:'text'}]}]},hidden:[]};
    const asks=await open({viewport:{width:390,height:844},hasTouch:true,isMobile:true}),message=`${question}, Video ${wide} px wide.`;
    await asks.evaluate(side=>localStorage.setItem('techies-review-panels',JSON.stringify({wide:side,narrow:side})),side);
    await asks.route('**/api/videos',async route=>{
      const list=question==='empty'?[]:await (await route.fetch()).json();
      await route.fulfill({json:list.map(video=>({...video,durationMs:video.durationMs*2}))});
    });
    await asks.reload();await asks.waitForFunction(()=>!document.querySelector('#gate').hidden);
    const whole=async()=>{
      await reachable(asks,['#gateTitle','#gateText','#gateBtn'],message);
      assert.ok(await asks.locator('#gateBtn').evaluate(button=>button.scrollWidth<=button.clientWidth),`The words on the button are whole: ${message}`);
    };
    if(wide===250){
      assert.equal((await box(asks,'video')).width,250);await whole();
      const touch=await asks.context().newCDPSession(asks),line=await settled(asks,'.seam[data-dir=row]'),y=line.y+line.height/4;
      const point=(type,x)=>touch.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{x,y}]});
      await point('touchStart',line.x);for(const by of [20,80,140])await point('touchMove',line.x-by);
      assert.deepEqual(await onScreen(asks),['video','timeline','text'],`The line stays under the finger: ${message}`);assert.equal((await box(asks,'video')).width,120,message);await point('touchEnd');
    }
    assert.deepEqual(await onScreen(asks),['video'],message);await whole();
    if(question==='empty')await answer(asks);else{await asks.unroute('**/api/videos');await asks.reload();await ready(asks);}
    assert.deepEqual(await onScreen(asks),['video','timeline','text'],message);
    assert.equal((await box(asks,'video')).width,120,`Answered: ${message}`);
    await asks.context().close();
  }

  // A window that gets wider draws the names anew: the one with the focus keeps it, with a question open and without.
  for(const question of [true,false]){
    const page=await open({viewport:{width:800,height:800}});
    if(question){await page.route('**/api/videos',route=>route.fulfill({json:[]}));await page.reload();await page.waitForFunction(()=>!document.querySelector('#gate').hidden);}
    await page.locator(tab('text')).focus();await page.setViewportSize({width:840,height:800});
    assert.deepEqual(await onScreen(page),['video','timeline','text','comments']);
    assert.equal(await page.evaluate(()=>document.activeElement.dataset.tab),'text',`The focus stays on Text ${question?'with':'without'} a question.`);
    await page.context().close();
  }

  // Four above each other and a question that takes its height from the others: a line moves its own two panels only.
  {const order=['video','comments','timeline','text'],layout={root:{dir:'col',sizes:[72,300,72,300],children:order.map(key=>({tabs:[key],active:key}))},hidden:[]};
    const asks=await open({viewport:{width:390,height:790}});
    await asks.evaluate(layout=>localStorage.setItem('techies-review-panels',JSON.stringify({wide:layout,narrow:layout})),layout);
    await asks.route('**/api/videos',route=>route.fulfill({json:[]}));await asks.reload();await asks.waitForFunction(()=>!document.querySelector('#gate').hidden);
    const heights=async()=>{await settled(asks,'#dock');const all={};for(const key of order)all[key]=(await box(asks,key)).height;return all;};
    const before=await heights(),line=await asks.locator('.seam[aria-label="Resize Timeline and Text"]').boundingBox(),x=line.x+200,y=line.y+line.height/2;
    assert.ok(before.video===264&&before.timeline===72,JSON.stringify(before));
    await asks.mouse.move(x,y);await asks.mouse.down();
    for(const by of [1,10,20]){
      await asks.mouse.move(x,y+by);
      assert.deepEqual(await heights(),{...before,timeline:72+by,text:before.text-by},`Only the two panels at the line change, ${by} px.`);
    }
    await asks.keyboard.press('Escape');assert.deepEqual(await heights(),before,'Escape puts the line back.');await asks.mouse.up();
    await asks.mouse.move(x,y);await asks.mouse.down();await asks.mouse.move(x,y+20);await asks.mouse.up();
    assert.deepEqual(await heights(),{...before,timeline:92,text:before.text-20});
    for(const width of [391,600,390]){
      await asks.setViewportSize({width,height:790});
      assert.deepEqual(await heights(),{...before,timeline:92,text:before.text-20},`A window of ${width} px changes no height.`);
    }
    await answer(asks);
    const after=await heights();assert.deepEqual([after.video,after.timeline],[88,92],'Answered: Video is low again, and the line stays moved.');
    assert.ok(Math.abs(after.comments-after.text-20)<=1,JSON.stringify(after));
    await asks.reload();await ready(asks);assert.deepEqual(await heights(),after,'And after a reload.');
    await asks.context().close();}

  // The questions about an updated cut: the whole name of the recording can be read, and the button keeps its short text whole.
  for(const [width,height] of [[320,844],[568,320]]){
    const cut=await open({viewport:{width,height},hasTouch:true,isMobile:true}),end='_the_last_words_of_the_name.mp4';
    await cut.route('**/api/videos',async route=>{const list=await (await route.fetch()).json();await route.fulfill({json:list.map(video=>({...video,durationMs:video.durationMs*2}))});});
    await cut.reload();
    await cut.getByRole('button',{name:'Try again',exact:true}).waitFor();
    await settled(cut,'#dock');await reachable(cut,['#gateBtn'],`Retry is in sight at ${width} px wide.`);

    // Only the web app asks the reviewer to choose the named file.
    await cut.route('**/api/local',route=>route.fulfill({json:{local:false}}));
    await cut.routeWebSocket('**/api/tab/**',()=>{});
    await cut.reload();
    await cut.locator('#gateTitle',{hasText:'Review a video from your computer'}).waitFor();
    const fileName='final_render_of_the_settings_walkthrough_'.repeat(4)+end;
    await load(cut,{videos:[{id:'cut',title:'Review',label:'Cut',fileName,fps:30,durationMs:durationMs*2}],comments:[]});
    await cut.locator('#gateTitle',{hasText:'Open the video'}).waitFor();
    await cut.locator('#video').evaluate(video=>{video.src='/media/panels';});
    await cut.locator('#gateTitle',{hasText:'Choose the updated video'}).waitFor();
    await settled(cut,'#dock');await reachable(cut,['#gateBtn'],`is whole when an updated cut is needed, ${width} px wide.`);
    const read=await cut.evaluate(end=>{
      const room=document.querySelector('.gate-text'),button=document.querySelector('#gateBtn'),words=document.querySelector('#gateText').firstChild,at=words.data.indexOf(end),range=document.createRange();
      if(at<0)return {named:false};
      range.setStart(words,at);range.setEnd(words,at+end.length);
      room.scrollTop=0;room.scrollTop=range.getBoundingClientRect().bottom-room.getBoundingClientRect().bottom;
      const seen=room.getBoundingClientRect(),last=[...range.getClientRects()].at(-1);
      return {named:true,inside:last.top>=seen.top-1&&last.bottom<=seen.bottom+1&&last.right<=seen.right+1,button:button.scrollWidth<=button.clientWidth};
    },end);
    assert.deepEqual(read,{named:true,inside:true,button:true},`The end of a long name can be read when an updated cut is needed, ${width} px wide.`);
    await cut.context().close();
  }

  // A small phone: the empty library keeps its button whole, and the words stay in sight once there is a cut.
  const small=await (await browser.newContext({viewport:{width:320,height:568},hasTouch:true,isMobile:true})).newPage();
  small.on('pageerror',error=>errors.push(error.message));
  await small.route('**/api/videos',route=>route.fulfill({json:[]}));
  await small.goto(base);await small.waitForFunction(()=>!document.querySelector('#gate').hidden);
  await settled(small,'#dock');await reachable(small,['#gateBtn'],'can be pressed in an empty library.');
  assert.equal((await small.locator('#gateBtn').boundingBox()).height,44,'The button keeps its height.');
  {const title=await small.locator('#gateTitle').boundingBox(),room=await small.locator('.gate-text').boundingBox();assert.ok(title.height>0&&title.y>=room.y-1&&title.y+title.height<=room.y+room.height+1,'The whole title is in sight.');}
  await small.locator('#gateBtn').tap();assert.equal(await small.locator('#localVideoDialog').isVisible(),true);
  await small.unroute('**/api/videos');await small.reload();await ready(small);
  await small.locator('.transcript-word').nth(2).tap();await small.locator('.bar-delete').tap();
  await small.waitForFunction(()=>document.querySelector('.transcript-word.removed-word')&&!document.querySelector('#cutPreviewBar').hidden);
  await settled(small,'#dock');
  {const text=await small.locator('#transcriptText').boundingBox();assert.ok(text.height>=40,`The words keep ${Math.round(text.height)} px.`);}
  await reachable(small,['.transcript-word[data-index="7"]','#undoTranscriptCut'],'can be reached on a small phone.');
  await small.locator('#undoTranscriptCut').tap();await small.waitForFunction(()=>!document.querySelector('.transcript-word.removed-word'));
  // With the keyboard open the edit bar moves up into what is left of the screen.
  await small.locator('.transcript-word').nth(2).tap();await settled(small,'#dock');
  await small.evaluate(()=>{const view=window.visualViewport;Object.defineProperty(view,'height',{configurable:true,get:()=>300});Object.defineProperty(view,'offsetTop',{configurable:true,get:()=>0});view.dispatchEvent(new Event('resize'));});
  await settled(small,'#dock');
  {const bar=await small.locator('#transcriptSelection').boundingBox();assert.ok(bar.y>=0&&bar.y+bar.height<=300,`The edit bar is above the keyboard (${Math.round(bar.y)} to ${Math.round(bar.y+bar.height)}).`);}
  await reachable(small,['.bar-delete','#transcriptNote','#clearTranscriptSelection'],'can be pressed above the keyboard.',300);
  await small.evaluate(()=>{delete window.visualViewport.height;delete window.visualViewport.offsetTop;window.visualViewport.dispatchEvent(new Event('resize'));});await small.keyboard.press('Escape');
  // The Panels menu stays on this narrow screen next to a long version name and the agent button.
  await small.evaluate(()=>{const label=document.querySelector('#libraryLabel');label.textContent='最終版のとても長いバージョン名';document.querySelector('#videoTitle').textContent='A walkthrough of the settings';document.querySelector('#agentBtn').hidden=false;document.querySelector('#agentBtn').className='ghost live';document.querySelector('#agentLabel').textContent='Claude connected';});
  for(const [width,least] of [[320,70],[360,100],[390,60]]){
    await small.setViewportSize({width,height:568});
    const name=await small.locator('#videoTitle').boundingBox(),more=await small.locator('#moreBtn').boundingBox();
    assert.ok(name.width>=least,`The video's name has ${Math.round(name.width)} px at ${width}.`);
    assert.ok(more.x+more.width<=width,`The whole bar fits at ${width}.`);
  }
  await small.setViewportSize({width:320,height:568});
  await small.locator('#panelsBtn').tap();
  await reachable(small,[1,2,3,4].map(n=>`#panelsMenu button:nth-child(${n})`),'is on the screen.');
  for(const height of await small.locator('#panelsMenu button').evaluateAll(list=>list.map(row=>row.getBoundingClientRect().height)))assert.ok(height>=44,`A row of the Panels menu is ${height} px high.`);

  // A narrow window beside the video: the comment form wraps, and both ways to save a range can be pressed.
  const middle=await open({viewport:{width:1024,height:700}});
  await middle.evaluate(()=>document.activeElement.blur());await middle.keyboard.press('c');await middle.locator('#noteText').fill('Long video');
  await middle.locator('#stamp').click();
  // The widest times, as in a video of two hours; only their width matters here.
  await middle.evaluate(()=>{document.querySelector('#stamp').textContent='1:59:58.000 – 1:59:59.000';document.querySelector('#clearRange').hidden=false;});
  for(const height of [700,420]){
    await middle.setViewportSize({width:1024,height});await settled(middle,'#dock');
    await reachable(middle,['#stamp','#noteStart','#noteEnd','#clearRange','#askAgentNote','#saveNote'],`can be pressed at 1024 by ${height}.`);
    const form=await middle.locator('#composer').boundingBox(),side=await box(middle,'comments');
    for(const id of ['#askAgentNote','#saveNote']){const b=await middle.locator(id).boundingBox();assert.ok(b.x>=form.x&&b.x+b.width<=form.x+form.width&&b.x+b.width<=side.x+side.width,id+' stays inside the form.');}
  }

  // The edit bar goes with its word when the Text panel moves.
  await middle.setViewportSize({width:1280,height:860});await middle.locator('#noteText').fill('');await middle.evaluate(()=>document.activeElement.blur());
  await middle.locator('.transcript-word').nth(10).click();
  await drag(middle,'text','video',.5,.05);await settled(middle,'#dock');
  await middle.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
  {const word=await selectedWord(middle),bar=await middle.locator('#transcriptSelection').boundingBox(),text=await box(middle,'text'),video=await box(middle,'video');
    assert.ok(text.y<video.y,'The text is above the video.');
    const gap=Math.max(bar.y-(word.y+word.height),word.y-(bar.y+bar.height));
    assert.ok(gap>=-1&&gap<60,`The edit bar stays beside its word (${Math.round(gap)} px).`);}
  await middle.keyboard.press('Escape');await middle.locator('#resetLayout').click();

  const saved=()=>middle.evaluate(()=>JSON.parse(localStorage.getItem('techies-review-panels')));
  const menu=async name=>{await middle.locator('#panelsBtn').click();await middle.locator('#panelsMenu button',{hasText:name}).click();await middle.keyboard.press('Escape');};
  // Listening without the video: a question in its panel brings it up for a moment, and changes meanwhile do not save it as shown.
  await menu('Video');await middle.route('**/api/videos',route=>route.fulfill({json:[]}));await middle.reload();await middle.waitForFunction(()=>!document.querySelector('#gate').hidden);
  assert.deepEqual(await onScreen(middle),['video','timeline','text','comments'],'The question is on screen.');
  await menu('Comments');assert.deepEqual(await onScreen(middle),['video','timeline','text'],'The question stays while another panel goes.');
  assert.deepEqual((await saved()).wide.hidden.sort(),['comments','video']);
  await middle.unroute('**/api/videos');await middle.reload();await ready(middle);
  assert.deepEqual(await onScreen(middle),['timeline','text'],'The video is still hidden afterwards.');
  await middle.locator('#resetLayout').click();
  // Listening view, and the browser asks to open the saved recording again. A panel moved onto that question comes in front
  // of it, with the mouse and with the keyboard, and opening the recording leaves the video hidden.
  for(const move of [page=>drag(page,'comments','video',.5,.5),async page=>{await page.locator(tab('comments')).focus();await page.keyboard.press('Shift+ArrowLeft');}]){
    const context=await browser.newContext({viewport:{width:1200,height:800}}),again=await context.newPage();again.on('pageerror',error=>errors.push(error.message));
    await again.addInitScript(()=>{delete window.showOpenFilePicker;});
    await again.route('**/api/local',route=>route.fulfill({status:404})); // as on the hosted page: the recording is known, its file is not
    const asks=title=>again.waitForFunction(text=>!document.querySelector('#gate').hidden&&document.querySelector('#gateTitle').textContent===text,title);
    await again.goto(base);await asks('Review a video from your computer');
    await again.evaluate(state=>new Promise((done,fail)=>{const request=indexedDB.open('video-review',1);request.onerror=fail;request.onsuccess=()=>{const write=request.result.transaction('kv','readwrite');write.objectStore('kv').put(state,'state');write.oncomplete=done;write.onerror=fail;};}),
      {videos:[{id:'panels',title:'Panels test',label:'Panels test · panels.mp4',fileName:'panels.mp4',fps:30,durationMs}],comments:[],appliedOps:[],transcripts:{panels:{words,cuts:[],revision:'synthetic-panels'}}});
    await again.locator('#panelsBtn').click();await again.locator('#panelsMenu button',{hasText:'Video'}).click();
    await again.reload();await asks('Open the video');
    assert.deepEqual(await onScreen(again),['video','timeline','text','comments'],'The question is on screen.');
    await move(again);
    assert.deepEqual(await onScreen(again),['timeline','text','comments'],'The moved panel is in front of the question.');
    assert.equal(await again.locator(tab('comments')).getAttribute('aria-selected'),'true');
    await again.locator('#libraryBtn').click();await again.locator('.library-open').click();await asks('Open the video');
    const [chooser]=await Promise.all([again.waitForEvent('filechooser'),again.locator('#gateBtn').click()]);await chooser.setFiles(media);
    await ready(again);assert.equal(await again.locator('#gate').isVisible(),false);
    assert.deepEqual(await onScreen(again),['timeline','text','comments'],'The video is hidden again once the recording is open.');
    assert.deepEqual(await again.evaluate(()=>JSON.parse(localStorage.getItem('techies-review-panels')).wide.hidden),['video']);
    await context.close();
  }
  // Two versions with one long title: the library marks the open one and shows the end of both names, also on the smallest phone.
  {const twins=await (await browser.newContext({viewport:{width:320,height:568}})).newPage();twins.on('pageerror',error=>errors.push(error.message));
    const title='A calm walkthrough of every setting in the new version',names=['v2.mp4','v3.mp4'];
    const versions=names.map((name,at)=>({id:at?'panels-3':'panels',title,label:`${title} · ${name}`,path:media,fps:30,durationMs}));
    await twins.route('**/api/videos',route=>route.fulfill({json:versions}));
    await twins.route('**/api/library/search*',route=>route.fulfill({json:versions}));
    await twins.goto(base);await ready(twins);
    for(const name of ['v3.mp4','v2.mp4']){
      await twins.locator('#libraryBtn').click();await twins.locator('.library-open',{hasText:name}).click();
      await twins.locator('#libraryBtn').click();await twins.locator('.library-open').nth(1).waitFor();
      // In one step: the list is drawn again when it opens.
      const rows=await twins.locator('.library-open').evaluateAll(list=>list.map(row=>{
        const label=row.querySelector('small'),text=label.firstChild,end=document.createRange();end.setStart(text,text.length-6);end.setEnd(text,text.length);
        const last=end.getBoundingClientRect(),at=document.elementFromPoint(last.x+last.width/2,last.y+last.height/2),box=label.getBoundingClientRect();
        return {name:end.toString(),open:row.getAttribute('aria-current')==='true'&&getComputedStyle(label,'::before').content.includes('✓'),whole:at===label&&last.width>0&&last.x>=box.x&&last.right<=box.right+.5&&last.bottom<=box.bottom+.5};
      }));
      assert.deepEqual(rows,names.map(each=>({name:each,open:each===name,whole:true})));
      await twins.keyboard.press('Escape');
    }
    await twins.close();}

  // Theater belongs to the wide window: another tab on a phone-sized window leaves it on.
  await middle.evaluate(()=>document.activeElement.blur());await middle.locator('#settingsBtn').click();await middle.locator('#theaterItem').click();await middle.keyboard.press('Escape');
  assert.deepEqual(await onScreen(middle),['video','timeline']);
  await middle.setViewportSize({width:390,height:860});await middle.locator(tab('comments')).click();assert.deepEqual(await onScreen(middle),['video','timeline','comments']);await middle.locator(tab('text')).click();
  await middle.setViewportSize({width:1280,height:860});assert.deepEqual(await onScreen(middle),['video','timeline'],'Theater is still on.');
  await middle.locator('#resetLayout').click();assert.deepEqual(await onScreen(middle),['video','timeline','text','comments']);

  // A timeline of a two-hour video, from its narrowest up: the times above the waveform never touch each other.
  const long=await (await browser.newContext({viewport:{width:1280,height:860}})).newPage();long.on('pageerror',error=>errors.push(error.message));
  await long.route('**/api/videos',route=>route.fulfill({json:[{id:'panels',title:'Panels test',label:'cut v2',path:media,fps:30,durationMs:7200000}]}));
  await long.addInitScript(()=>{
    const {fillText,clearRect}=CanvasRenderingContext2D.prototype,times=window.times={};
    CanvasRenderingContext2D.prototype.clearRect=function(...args){times[this.canvas.id]=[];return clearRect.apply(this,args);};
    CanvasRenderingContext2D.prototype.fillText=function(text,x,y){const w=this.measureText(text).width,start=x-(this.textAlign==='right'?w:this.textAlign==='center'?w/2:0);(times[this.canvas.id]||=[]).push({text,start,end:start+w});return fillText.call(this,text,x,y);};
  });
  // The recording is shorter than two hours, so the Video panel may ask for another and cover the words: wait for the timeline itself.
  const twoHours=()=>long.waitForFunction(()=>document.querySelector('#waveformCanvas').dataset.endMs==='7200000');
  await long.goto(base);await long.locator('#waveformToggle').click();await twoHours();
  for(const [share,count] of [[.01,1],[.16,2],[.28,3],[.6,5]]){
    await long.evaluate(part=>localStorage.setItem('techies-review-panels',JSON.stringify({wide:{root:{dir:'row',sizes:[1-part,part],children:[{tabs:['video','text','comments'],active:'text'},{tabs:['timeline'],active:'timeline'}]},hidden:[]}})),share);
    await long.reload();await twoHours();await settled(long,'#dock');
    const {times,wide}=await long.evaluate(()=>({times:window.times.waveformCanvas,wide:document.querySelector('#waveformWrap').clientWidth}));
    assert.equal(times.length,count,`${count} times on ${wide} px: ${times.map(time=>time.text)}`);
    times.forEach((time,at)=>assert.ok(time.start>=-1&&time.end<=wide+1&&(!at||time.start>=times[at-1].end+4),`"${time.text}" is whole and apart on ${wide} px.`));
  }
  await long.close();

  // A window that crosses the phone width while a line is held: each layout stays what it was.
  await middle.locator(line).focus();await middle.keyboard.press('ArrowLeft');
  const kept=await saved();
  {const seam=await settled(middle,line);await middle.mouse.move(seam.x,seam.y+300);await middle.mouse.down();await middle.mouse.move(seam.x-120,seam.y+300,{steps:4});
    await middle.setViewportSize({width:700,height:860});await middle.mouse.move(300,400,{steps:3});await middle.mouse.up();}
  assert.deepEqual(await onScreen(middle),['video','timeline','text'],'The phone keeps its own layout.');
  assert.deepEqual(await saved(),kept,'An interrupted drag saves nothing.');
  await middle.reload();await ready(middle);assert.deepEqual(await onScreen(middle),['video','timeline','text']);
  await middle.setViewportSize({width:1280,height:860});assert.deepEqual(await onScreen(middle),['video','timeline','text','comments']);await fills(middle,'The wide layout is whole.');

  // C in full screen: what is typed next goes into the comment.
  await middle.locator('#fullscreen').click();await middle.waitForFunction(()=>document.fullscreenElement?.id==='dock');await settled(middle,'#dock');
  await middle.evaluate(()=>document.activeElement.blur());await middle.keyboard.press('c');await middle.keyboard.type('From full screen');
  assert.equal(await middle.locator('#noteText').inputValue(),'From full screen');
  await middle.waitForFunction(()=>!document.fullscreenElement);assert.equal(await middle.evaluate(()=>document.activeElement.id),'noteText','The box keeps the focus.');
  assert.ok((await onScreen(middle)).includes('comments'));

  assert.deepEqual(errors,[]);
  console.log('PASS movable panels: drag, tabs, lines, hide and show, Reset, reload, keyboard, touch, phone');
}finally{await browser?.close();server.kill();await rm(temp,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
