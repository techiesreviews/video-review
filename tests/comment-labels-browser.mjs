// Use a synthetic backup in a fresh browser, with no network or real review data.
import assert from 'node:assert/strict';
import {chromium} from 'playwright';

const video={id:'v',title:'Review',label:'Cut',durationMs:10000,fps:30};
const old={id:'old',videoId:'v',startMs:1500,endMs:null,category:'edit',status:'open',text:'Old note',createdAt:'2026-01-01T00:00:00Z'};
const ai={...old,id:'ai',author:'ai',text:'Mix',startMs:5000,endMs:7000,labels:['Music']};
const backup=JSON.stringify({videos:[video],comments:[old,ai,{...old,id:'same',startMs:5000,endMs:8000,text:'Same frame'}]});
const browser=await chromium.launch();
try{
  for(const width of [1440,390]){
    const page=await browser.newPage({viewport:{width,height:844},hasTouch:width===390,isMobile:width===390});
    page.setDefaultTimeout(5000);
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.route('**/*',route=>{
      const {hostname,pathname}=new URL(route.request().url());
      if(hostname!=='review.example')return route.abort();
      if(pathname==='/api/local')return route.fulfill({json:{local:false}});
      return route.fulfill({path:'web'+(pathname==='/'?'/index.html':pathname)});
    });
    await page.routeWebSocket('**/api/tab/**',()=>{});
    await page.goto('https://review.example');
    await page.locator('#moreBtn').click();
    const file=page.waitForEvent('filechooser');
    await page.locator('#importBtn').click();
    await (await file).setFiles({name:'review.json',mimeType:'application/json',buffer:Buffer.from(backup)});
    const comments=async()=>{
      if(width===390)await page.locator('.panel[data-on] [data-tab=comments]').tap();
      await page.locator('#noteText').waitFor();
    };
    await comments();
    await page.locator('[data-id=old]').waitFor();
    assert.equal(await page.locator('[data-id=old] .comment-labels').count(),0);
    assert.deepEqual(await page.locator('.pin-author').allTextContents(),['L','AI','L']);
    const [agent,reviewer]=await page.locator('.pin-author').evaluateAll(nodes=>nodes.slice(1).map(n=>n.getBoundingClientRect()));
    assert.ok(agent.left>=reviewer.right||reviewer.left>=agent.right,'Two authors on one frame remain visible');
    assert.ok(await page.locator('.pin-author').nth(1).evaluate(marker=>{
      const b=marker.getBoundingClientRect();
      return document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)===marker;
    }),'The other author’s range does not intercept clicks on AI');
    assert.match(await page.locator('.pin').first().getAttribute('aria-label'),/Lex/);
    const draft=page.locator('#composer'),note=page.locator('.comment',{hasText:'New note'});
    assert.equal(await draft.locator('#stamp').isVisible(),true);
    assert.equal(await draft.locator('#saveNote').innerText(),'Send');
    await draft.locator('textarea').fill('New note');
    assert.equal(await draft.locator('#askAgentNote').isVisible(),false);
    assert.deepEqual(await draft.locator('[aria-pressed]').allTextContents(),['Edit','Graphics','Important','Music','SFX']);
    const press=async(box,name)=>box.getByRole('button',{name,exact:true}).click();
    const last=draft.getByRole('button',{name:'SFX'}),before=await last.boundingBox();
    await press(draft,'Music');await press(draft,'Graphics');
    assert.deepEqual(await last.boundingBox(),before,'Label choices do not move');
    await press(draft,'Send');
    await note.waitFor();
    assert.equal(await note.locator('.comment-labels').innerText(),'Graphics · Music');
    assert.equal(await draft.locator('[aria-pressed=true]').count(),0);
    const filter=page.locator('#labelFilter');
    await filter.selectOption('Edit',{force:true});assert.equal(await page.locator('.comment').count(),0);
    await filter.selectOption('Music',{force:true});assert.equal(await page.locator('.comment').count(),2);
    await note.hover();await press(note,'Labels');await page.keyboard.press('Escape');
    assert.equal(await note.locator('.label-options').count(),0);
    await note.hover();await press(note,'Labels');await press(note,'Music');await press(note,'SFX');await press(note,'Save');
    await note.waitFor({state:'detached'});
    assert.equal(await page.locator('#count').innerText(),'1');
    await page.locator('[data-id=ai] .resolve').click();
    await page.locator('.pin[aria-label*="AI"] .pin-author').click();
    assert.equal(await filter.inputValue(),'Music');
    assert.equal(await page.locator('[data-filter=done]').evaluate(n=>n.classList.contains('active')),true);
    await page.locator('.pin[aria-label*="Lex"]').first().click();
    assert.equal(await filter.inputValue(),'');
    await page.reload();await comments();
    assert.equal(await note.locator('.comment-labels').innerText(),'Graphics · SFX');
    await note.hover();await press(note,'Delete');await page.locator('#toastAction').click();
    assert.equal(await note.locator('.comment-labels').innerText(),'Graphics · SFX');
    for(const enabled of [false,true]){
      if(enabled)await page.locator('#waveformToggle').click();
      assert.ok(await page.locator('.pin[aria-label*="AI"]').evaluate(pin=>{
        const track=pin.parentNode.getBoundingClientRect();
        return Math.abs(pin.getBoundingClientRect().right-track.left-track.width*.7)<1;
      }),'The 5–7 second range ends at 70%');
      assert.ok(await page.locator('.pin-author').evaluateAll(markers=>markers.every(marker=>{
        const area=marker.closest('#pins').getBoundingClientRect(),box=marker.getBoundingClientRect();
        return box.left>=area.left&&box.right<=area.right;
      })),'Even a marker at the start has room for the letter');
    }
    assert.ok(await page.locator('#sidePanel').evaluate(n=>n.scrollWidth<=n.clientWidth));
    assert.deepEqual(errors,[]);
    if(process.env.LABEL_SHOTS)await page.screenshot({path:process.env.LABEL_SHOTS+'/labels-'+width+'.png'});
    await page.close();
    console.log('PASS comment labels, filter, authors and reload at '+width);
  }
}finally{await browser.close();}
