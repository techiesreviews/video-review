// Browser check of cuts whose save gets no readable answer, on a tiny made-up video: a Delete across an earlier cut,
// saves a tunnel refuses with an empty answer, saves that land while their answer is lost, and the retry after each
// (TOOLS-629). The page reaches the app through a small stand-in for a private tunnel. It never opens a real review.
// Run: node tests/save-answer-browser.mjs (needs Playwright and ffmpeg).
// SAVE_ANSWER_TUNNEL=<path to cloudflared> runs the same steps through a real quick tunnel, closed at the end.
// Its address is public, so there the stand-in answers only requests with this run's own random key.
// SAVE_ANSWER_SHOTS=<folder> also saves a screenshot of the failed-save message at desktop and phone width.
import {chromium} from 'playwright';
import {spawn,spawnSync} from 'node:child_process';
import {createServer,request as send} from 'node:http';
import {request as sendSecure} from 'node:https';
import {randomUUID} from 'node:crypto';
import {mkdtemp,writeFile,mkdir,readFile,rm} from 'node:fs/promises';
import {resolve4} from 'node:dns/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import assert from 'node:assert/strict';

const root=resolve('.'),temp=await mkdtemp(join(tmpdir(),'video-save-answer-')),port=Number(process.env.SAVE_ANSWER_PORT||8897);
const python=process.env.VIDEO_REVIEW_PYTHON||(process.platform==='win32'?'python':'python3'),shots=process.env.SAVE_ANSWER_SHOTS;
const media=join(temp,'words.mp4'),fps=30;
const encoded=spawnSync('ffmpeg',['-v','error','-y','-f','lavfi','-i',`color=c=0x1b1f3b:s=320x180:r=${fps}:d=8`,'-f','lavfi','-i','sine=frequency=440:sample_rate=48000:duration=8','-c:v','libx264','-preset','ultrafast','-pix_fmt','yuv420p','-c:a','aac','-b:a','64k','-shortest',media]);
assert.equal(encoded.status,0,String(encoded.error||encoded.stderr));
const words=[];for(let i=0;i<16;i++)words.push({id:'W'+i,text:'word'+i,startMs:i*500+50,endMs:i*500+450});
await writeFile(join(temp,'manifest.json'),JSON.stringify([{id:'words',title:'Save answer test',label:'Synthetic',path:media,fps,durationMs:8000,keepRanges:[[0,240]]}]));
await mkdir(join(temp,'transcripts'));
const transcriptFile=join(temp,'transcripts/words.json'),commentsFile=join(temp,'comments.json');
const onDisk=async()=>JSON.parse(await readFile(transcriptFile,'utf8')).draftEdits||[];
const openNotes=async()=>JSON.parse(await readFile(commentsFile,'utf8')).comments.filter(c=>c.status==='open').map(c=>c.id).sort();
/** Waits until exactly these notes are open: the notes of earlier tries are closed just after the retry is saved. */
async function notesOpen(ids,message){
  for(let tries=0;tries<60&&String(await openNotes())!==String([...ids].sort());tries++)await new Promise(r=>setTimeout(r,100));
  assert.deepEqual(await openNotes(),[...ids].sort(),message);
}

// The stand-in. refuse(request): answered 403 with no body, before the app hears of it, as the tunnel of TOOLS-629 did.
// lose(request): the app handles it, but its answer never comes back. down: nothing gets through at all.
const keyed=process.env.SAVE_ANSWER_TUNNEL?{'x-save-answer-key':randomUUID()}:{};
const strange=request=>Object.entries(keyed).some(([name,key])=>request.headers[name]!==key);
const line={refuse:()=>false,lose:()=>false,down:false};
const savesCuts=request=>request.method==='POST'&&request.url.startsWith('/api/transcript/');
const adds=request=>request.method==='POST'&&request.url==='/api/comments';
const proxy=createServer((request,answer)=>{
  if(strange(request)){request.resume();answer.writeHead(403).end();return;}
  if(line.down&&request.url.startsWith('/api/'))return request.socket.destroy();
  if(line.refuse(request)){request.resume();answer.writeHead(403).end();return;}
  const lost=line.lose(request),headers={...request.headers,host:`127.0.0.1:${port}`};
  if(headers.origin)headers.origin=`http://127.0.0.1:${port}`;
  const onward=send({host:'127.0.0.1',port,method:request.method,path:request.url,headers},reply=>{
    if(lost){reply.resume();reply.on('end',()=>{line.afterLoss?.();request.socket.destroy();});return;}
    answer.writeHead(reply.statusCode,reply.headers);reply.pipe(answer);
  });
  onward.on('error',()=>answer.destroy());answer.on('close',()=>onward.destroy());request.pipe(onward);
});
const server=spawn(python,[join(root,'server.py'),'--port',String(port),'--data-dir',temp],{cwd:root,windowsHide:true,stdio:'ignore'});
let browser,tunnel,base,found=[];
try{
  let up=false,why='no answer';
  for(let i=0;i<80&&!up;i++){
    try{const reply=await fetch(`http://127.0.0.1:${port}/api/local`);up=reply.ok;why=`status ${reply.status}`;}catch(error){why=error.cause?.message||error.message;}
    if(!up)await new Promise(r=>setTimeout(r,100));
  }
  if(!up)throw Error(`The test server did not start: ${why}`);
  await new Promise(done=>proxy.listen(0,'127.0.0.1',done));
  base=`http://127.0.0.1:${proxy.address().port}`;
  if(process.env.SAVE_ANSWER_TUNNEL){
    await writeFile(join(temp,'none.yml'),''); // its own empty settings, so none of this computer's are used
    tunnel=spawn(process.env.SAVE_ANSWER_TUNNEL,['tunnel','--no-autoupdate','--config',join(temp,'none.yml'),'--url',base],{stdio:['ignore','ignore','pipe']});
    base=await new Promise((done,reject)=>{
      let log='',url;const timer=setTimeout(()=>reject(Error('The tunnel did not start: '+log.slice(-500))),40000);
      tunnel.stderr.on('data',chunk=>{log+=chunk;url??=log.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/)?.[0];if(url&&/Registered tunnel connection/.test(log)){clearTimeout(timer);done(url);}});
      tunnel.once('exit',()=>{clearTimeout(timer);reject(Error('The tunnel stopped: '+log.slice(-500)));});
    });
    // A new tunnel's name can take minutes to be known, but every quick tunnel is reached at trycloudflare.com's own
    // address, told apart by host name. Its first answers come and go, so wait for ten good ones in a row.
    const host=new URL(base).hostname,[address]=await resolve4('trycloudflare.com');
    const answers=()=>new Promise(done=>{
      const ask=sendSecure({host:address,servername:host,path:'/api/local',headers:{host,...keyed},timeout:5000},reply=>{reply.resume();done(reply.statusCode===200);});
      ask.on('error',()=>done(false));ask.on('timeout',()=>ask.destroy());ask.end();
    });
    const until=Date.now()+120000;
    for(let good=0;good<10;){
      good=await answers()?good+1:0;
      if(Date.now()>until)throw Error('The tunnel never answered steadily.');
      await new Promise(r=>setTimeout(r,1000));
    }
    assert.equal((await fetch(`http://127.0.0.1:${proxy.address().port}/api/local`)).status,403,'a request without the key is refused');
    found=[`--host-resolver-rules=MAP ${host} ${address}`];
  }
  browser=await chromium.launch({headless:true,args:found});
  for(const [name,viewport] of [['desktop',{width:1440,height:960}],['phone',{width:390,height:844}]]){
    await writeFile(commentsFile,JSON.stringify({comments:[]}));
    await writeFile(transcriptFile,JSON.stringify({words,cuts:[],revision:'synthetic'}));
    const page=await browser.newPage({viewport,isMobile:name==='phone',hasTouch:name==='phone',extraHTTPHeaders:keyed}),errors=[];
    page.setDefaultTimeout(15000);
    page.on('pageerror',error=>errors.push(error.message));
    // A private tunnel can let only cut saves through, told by how they end.
    page.on('request',r=>{if(savesCuts({method:r.method(),url:new URL(r.url()).pathname})&&!r.postData().endsWith(',"editsOnly":true}'))errors.push('a cut save without its ending');});
    const open=async()=>{
      // A new quick tunnel can answer with an error page for its first seconds.
      for(let tries=0;;tries++)try{await page.goto(base);await page.waitForSelector('.transcript-word',{timeout:8000});return;}
      catch(error){if(!tunnel||tries>4)throw error;await new Promise(r=>setTimeout(r,2000));}
    };
    const word=i=>page.locator('.transcript-word').nth(i);
    const gone=()=>page.locator('.transcript-word.removed-word').count();
    const cutTo=count=>page.waitForFunction(n=>document.querySelectorAll('.transcript-word.removed-word').length===n,count);
    const chosen=()=>page.locator('.transcript-word.selected').allInnerTexts();
    const select=async(a,b)=>{await word(a).click();await word(b).click({modifiers:['Shift']});};
    const erase=()=>page.locator('.bar-delete').click();
    const undo=()=>page.locator('#undoTranscriptCut').click();
    /** The message of a save that failed, wherever the page shows it. */
    const said=async()=>{
      await page.waitForFunction(()=>document.querySelector('#toast.show.error')||/^Not saved|^No answer/.test(document.querySelector('#barStatus').textContent));
      return page.evaluate(()=>document.querySelector('#toast.show.error')?`toast: ${document.querySelector('#toastText').textContent}`:document.querySelector('#barStatus').textContent);
    };
    const oneCut=async(ids,message)=>{
      const cuts=await onDisk();
      assert.deepEqual(cuts.map(e=>e.wordIds),[ids],`${name}: ${message}: one cut.`);
      await notesOpen([cuts[0].commentId],`${name}: ${message}: one open note, the cut's own.`);
    };
    await open();

    // A Delete across an earlier cut, a reload, and Undo.
    await select(2,3);await erase();await cutTo(2);
    const [earlier]=await onDisk();
    const same=async message=>{const cuts=await onDisk();assert.deepEqual(cuts,[earlier],`${name}: ${message}: the earlier cut is as it was.`);};
    await select(1,5);await erase();await cutTo(5);
    assert.deepEqual((await onDisk()).map(e=>e.wordIds),[['W1','W2','W3','W4','W5']],`${name}: the Delete takes the earlier cut in.`);
    await open();assert.equal(await gone(),5,`${name}: the edit is there after a reload.`);
    await undo();await cutTo(2);await same('Undo after a reload');

    // Cut saves refused with an empty answer before the app hears of them: the cause of TOOLS-629.
    line.refuse=savesCuts;
    await select(1,5);await erase();
    assert.equal(await said(),'Not saved. Try again.',`${name}: an empty refusal says so plainly.`);
    assert.deepEqual(await chosen(),['word1','word2','word3','word4','word5'],`${name}: the selection is kept.`);
    assert.equal(await gone(),2);await same('a refused save');
    await notesOpen([earlier.commentId],`${name}: no open note claims the refused cut.`);
    if(shots){await mkdir(shots,{recursive:true});await page.screenshot({path:join(shots,`not-saved-${name}.png`)});}
    line.refuse=()=>false;
    await erase();await cutTo(5);await undo();await cutTo(2);await same('Undo after the retry');

    // The save lands but its answer is lost: the page reads back what was saved, so there is nothing to retry.
    const once=which=>{let left=1;return request=>which(request)&&left-->0;};
    line.lose=once(savesCuts);
    await select(1,5);await erase();await cutTo(5);
    assert.equal((await onDisk()).length,1);assert.equal((await onDisk())[0].takenIn[0].id,earlier.id);
    line.lose=once(savesCuts);
    await undo();await cutTo(2);await same('an Undo whose answer was lost');

    // The connection goes with the answer, so the page cannot find out. Delete again, once it is back, makes one cut.
    line.lose=once(savesCuts);line.afterLoss=()=>{line.down=true;};
    await select(1,5);await erase();
    assert.equal(await said(),'No answer, so this may not be saved. Try again.',name);
    assert.deepEqual(await chosen(),['word1','word2','word3','word4','word5'],`${name}: the selection is kept.`);
    assert.equal((await onDisk())[0].wordIds.length,5,'the save did land');
    line.down=false;await page.locator('#toast').evaluate(n=>n.classList.remove('show','error'));
    await erase();await cutTo(5);
    const joined=(await onDisk())[0];
    assert.deepEqual((await onDisk()).map(e=>e.wordIds.length),[5],`${name}: the retry does not cut twice.`);
    await notesOpen([earlier.commentId,joined.commentId],`${name}: the lost try leaves no open note.`);
    await open();assert.equal(await gone(),5);

    // The same for Undo: trying again must not undo the earlier cut as well.
    line.lose=once(savesCuts);
    await undo();await page.waitForFunction(()=>document.querySelector('#toast.show.error')||document.querySelector('#barStatus').textContent);
    await same('an Undo that landed unheard');
    line.down=false;await page.locator('#toast').evaluate(n=>n.classList.remove('show','error'));
    await undo();await cutTo(2);await same('the retried Undo');
    await notesOpen([earlier.commentId],`${name}: the undone cut's note is closed.`);

    // The answer about the note is lost: no second note for the same cut.
    line.afterLoss=null;await undo();await cutTo(0);
    line.lose=once(adds);
    await select(8,9);await erase();await cutTo(2);await oneCut(['W8','W9'],'a lost answer about the note');
    await undo();await cutTo(0);await notesOpen([],name);
    line.afterLoss=()=>{line.down=true;};line.lose=once(adds);
    await select(8,9);await erase();await said();
    assert.deepEqual(await onDisk(),[]);
    line.down=false;line.afterLoss=null;await page.locator('#toast').evaluate(n=>n.classList.remove('show','error'));
    await erase();await cutTo(2);await oneCut(['W8','W9'],'a retry after the note was saved unheard');
    const [kept]=await onDisk();

    // The same, and then a reload instead of a retry: the note of the cut that was never saved is closed.
    line.afterLoss=()=>{line.down=true;};line.lose=once(adds);
    await select(12,13);await erase();await said();
    assert.equal((await openNotes()).length,2,`${name}: the note of the lost try is open.`);
    line.down=false;line.afterLoss=null;
    await open();await notesOpen([kept.commentId],`${name}: after a reload no open note claims words that play.`);

    // A note closed in the background leaves a reply being typed alone.
    line.afterLoss=()=>{line.down=true;};line.lose=once(adds);
    await select(12,13);await erase();await said();line.down=false;line.afterLoss=null;
    let release;const held=new Promise(done=>{release=done;});
    await page.route('**/api/comments',async route=>{if(route.request().postData()?.includes('"status":"done"'))await held;await route.continue();});
    await page.locator('#toast').evaluate(n=>n.classList.remove('show','error'));
    await erase();await cutTo(4);
    await page.locator(`.comment[data-id="${kept.commentId}"]`).locator('button',{hasText:/^Reply$/}).evaluate(n=>n.click()); // the list can be behind another tab
    const typing=page.locator('.comment .reply-box textarea');await typing.evaluate(n=>{n.value='Half a reply';});
    const closed=page.waitForResponse(r=>r.url().endsWith('/api/comments')&&!!r.request().postData()?.includes('"status":"done"'));
    release();await (await closed).finished();await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))); // the page has drawn its answer
    await notesOpen((await onDisk()).map(e=>e.commentId),`${name}: the lost try's note is closed.`);
    assert.equal(await typing.inputValue(),'Half a reply',`${name}: the reply being typed stays.`);
    assert.deepEqual(errors,[]);
    await page.close();
  }
  console.log(`PASS: cuts whose save gets no readable answer, ${tunnel?'through a real quick tunnel':'through a stand-in tunnel'}, at desktop and phone width: a Delete across an earlier cut, reload, Undo, refused, lost and retried saves.`);
}finally{
  await browser?.close();
  if(tunnel&&tunnel.exitCode===null){const ended=new Promise(done=>tunnel.once('exit',done));tunnel.kill();await ended;console.log('The tunnel is closed.');}
  proxy.closeAllConnections();proxy.close();server.kill();
  await rm(temp,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
