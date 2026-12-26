// Browser check of the waveform on a review copy of 3 GB (TOOLS-479), made up on the spot: a 70 s MP4 whose index is
// moved behind 3 GB of padding (a sparse file, so the padding takes no disk space). It never opens a real review.
// The video in it weighs what a recording does (8 Mbit/s of noise, 70 MB), so real video lies between the sound's
// frames and the limits on what is read mean something (TOOLS-481).
// It checks that the waveform builds with no "use a smaller file" message, fills in from left to right, reads each
// stretch in reads of 4 MB at most and nothing of the file twice, that a Delete on the part already in uses the sound
// while one past it follows the word times, and that the sound read in stretches lines up with the whole file's
// decode. Opened as a chosen file, as online, a build stopped part way or failed part way leaves nothing behind (no
// bars, and no loudness that would place a cut), a small file that cannot be read in stretches is decoded whole, and
// a 3 GB fragmented MP4 says what to do instead.
// Run: node tests/big-waveform-browser.mjs (needs Playwright and ffmpeg).
import {chromium} from 'playwright';
import {spawn,spawnSync} from 'node:child_process';
import {mkdtemp,writeFile,mkdir,readFile,rm,open,copyFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import assert from 'node:assert/strict';
import {removalBounds} from '../web/cut-core.js';
import {wordSelection} from '../web/transcript-core.js';
import {readIndex,soundTrack,stretches,LEAD_FRAMES,LONGEST_READ} from '../web/mp4-audio.js';
import {PYTHON} from './python.mjs';
import {waitForApp} from './local-app.mjs';

const root=resolve('.'),temp=await mkdtemp(join(tmpdir(),'video-big-waveform-')),port=Number(process.env.BIG_WAVEFORM_PORT||8898),base=`http://127.0.0.1:${port}`;
const small=join(temp,'small.mp4'),big=join(temp,'big.mp4'),fps=30,durationMs=70000,PAD=3*1024**3;
// Noise, loud for 0.95 s of every 1.5 s: noise has no repeating shape, so a stretch placed a little off would show.
// The picture is noise too, held at 8 Mbit/s: it does not compress, so the file weighs what a recording of that rate does.
const encoded=spawnSync('ffmpeg',['-v','error','-y','-f','lavfi','-i',`testsrc2=s=640x360:r=${fps}:d=70`,'-f','lavfi','-i','anoisesrc=color=pink:sample_rate=48000:duration=70:amplitude=0.4','-vf','noise=alls=80:allf=t+u','-af',"volume='if(lt(mod(t,1.5),0.95)+between(t,2.7,2.76),1,0)':eval=frame",'-c:v','libx264','-preset','ultrafast','-b:v','8M','-minrate','8M','-maxrate','8M','-bufsize','4M','-pix_fmt','yuv420p','-c:a','aac','-b:a','96k','-shortest',small],{windowsHide:true,encoding:'utf8'});
assert.equal(encoded.status,0,encoded.stderr);
// The big copy: the same file with a 3 GB free box before its index (moov), which ffmpeg writes at the end.
const bytes=await readFile(small);let moovAt=0;
for(let at=0;at+8<=bytes.length;){const size=bytes.readUInt32BE(at);if(bytes.toString('latin1',at+4,at+8)==='moov'){moovAt=at;break;}at+=size===1?Number(bytes.readBigUInt64BE(at+8)):size;}
assert.ok(moovAt>0,'the made-up MP4 has its index at the end');
// Where each stretch's sound lies in the file (the same in the big copy, whose padding comes after the media): from its
// first lead frame to the end of its last frame, and how much of that is sound.
const track=soundTrack(await readIndex(async(start,end)=>bytes.subarray(start,end),bytes.length));
const layout=stretches(track).map(([first,last])=>{
  const lead=Math.max(0,first-LEAD_FRAMES);let sound=0;for(let i=lead;i<last;i++)sound+=track.sizes[i];
  return {start:track.offsets[lead],end:track.offsets[last-1]+track.sizes[last-1],sound};
});
const MB=1024*1024,mb=n=>(n/MB).toFixed(1);
assert.ok(layout.length===4&&layout.every(part=>part.end-part.start>LONGEST_READ&&part.sound<MB/2),
  `the made-up video weighs something real: each stretch's sound (${layout.map(part=>mb(part.sound))} MB) lies across more than 4 MB of the file (${layout.map(part=>mb(part.end-part.start))} MB)`);
/**
 * The sound reads of one build ([{start, end}] in the order read), a stretch at a time, checked: no read longer than
 * 4 MB, each stretch reading only its own part of the file, forward, nothing twice. A stretch starts two frames back
 * (its lead frames), so its first read starts before the last stretch's last read ended. Returns the bytes read for
 * each stretch.
 */
function stretchReads(list,what){
  const groups=[];
  for(const read of list){
    if(read.start<track.offsets[0]||read.end>moovAt)continue; // box headers and the index
    if(!groups.length||read.start<groups.at(-1).at(-1).end)groups.push([]);
    groups.at(-1).push(read);
  }
  assert.equal(groups.length,layout.length,`${what}: the sound is read in ${layout.length} stretches`);
  return groups.map((group,k)=>{
    const {start,end,sound}=layout[k],sizes=group.map(read=>read.end-read.start),read=sizes.reduce((n,size)=>n+size,0);
    assert.ok(sizes.every(size=>size<=LONGEST_READ),`${what}, stretch ${k+1}: no read is longer than 4 MB: ${sizes.map(mb)} MB`);
    assert.ok(group.every((part,i)=>part.start>=start&&part.end<=end&&(!i||part.start>=group[i-1].end)),`${what}, stretch ${k+1}: it reads only its own part of the file, forward, nothing twice`);
    assert.ok(read>=sound&&read<=end-start,`${what}, stretch ${k+1}: ${read} bytes read, at least its sound (${sound}) and at most its part of the file (${end-start})`);
    return read;
  });
}
const span=range=>{const [,start,last]=/^bytes=(\d+)-(\d+)$/.exec(range);return {start:Number(start),end:Number(last)+1};};
const free=Buffer.alloc(16);free.writeUInt32BE(1,0);free.write('free',4,'latin1');free.writeBigUInt64BE(BigInt(PAD),8);
const file=await open(big,'w');
// Windows keeps a file sparse only when told to; without it the padding would be 3 GB of real zeros on the disk.
if(process.platform==='win32')assert.equal(spawnSync('fsutil',['sparse','setflag',big],{windowsHide:true}).status,0,'the big copy is marked sparse');
try{await file.write(bytes,0,moovAt,0);await file.write(free,0,16,moovAt);await file.write(bytes,moovAt,bytes.length-moovAt,moovAt+PAD);}finally{await file.close();}
// A fragmented copy as a recorder writes it (its frames listed in each fragment, not in the index), small as it comes
// and as a 3 GB file: the padding goes at its end, after the last fragment.
const fragmentedSmall=join(temp,'fragmented-small.mp4'),fragmented=join(temp,'fragmented.mp4');
const remuxed=spawnSync('ffmpeg',['-v','error','-y','-i',small,'-c','copy','-movflags','frag_keyframe+empty_moov',fragmentedSmall],{windowsHide:true,encoding:'utf8'});
assert.equal(remuxed.status,0,remuxed.stderr);
await copyFile(fragmentedSmall,fragmented);
const fragmentedBytes=(await readFile(fragmented)).length,tail=await open(fragmented,'r+');
if(process.platform==='win32')assert.equal(spawnSync('fsutil',['sparse','setflag',fragmented],{windowsHide:true}).status,0,'the fragmented copy is marked sparse');
try{await tail.write(free,0,16,fragmentedBytes);await tail.truncate(fragmentedBytes+PAD);}finally{await tail.close();}
// And a 3 GB copy with no sound at all, as a long screen recording can be.
const silent=join(temp,'silent.mp4');
const stripped=spawnSync('ffmpeg',['-v','error','-y','-i',small,'-c','copy','-an',silent],{windowsHide:true,encoding:'utf8'});
assert.equal(stripped.status,0,stripped.stderr);
const silentBytes=(await readFile(silent)).length,silentTail=await open(silent,'r+');
if(process.platform==='win32')assert.equal(spawnSync('fsutil',['sparse','setflag',silent],{windowsHide:true}).status,0,'the silent copy is marked sparse');
try{await silentTail.write(free,0,16,silentBytes);await silentTail.truncate(silentBytes+PAD);}finally{await silentTail.close();}
// A word over each loud stretch, a little inside its sound (0 to 950 ms of every 1.5 s), so the pauses either side are
// within the cut's search and a cut from the sound differs from one from the word times.
const words=[];for(let i=0;i<46;i++)words.push({id:'W'+i,text:'word'+i,startMs:i*1500+60,endMs:i*1500+890});
// Word 1 is 20 ms long in the transcript, right against its neighbours: too short to cut by the word times alone (under
// a frame). The sound has a short burst there with quiet either side (2.70 to 2.76 s, in the pause before word 2's
// sound), so the loudness gives it a cut.
words[0].endMs=words[1].startMs=2720;words[1].endMs=words[2].startMs=2740;
await writeFile(join(temp,'manifest.json'),JSON.stringify([
  {id:'big',title:'Big waveform test',label:'Synthetic',path:big,fps,durationMs,keepRanges:[[0,durationMs*fps/1000]]},
  {id:'small',title:'Big waveform test, small copy',label:'Synthetic',path:small,fps,durationMs,keepRanges:[[0,durationMs*fps/1000]]}]));
await writeFile(join(temp,'comments.json'),JSON.stringify({comments:[]}));
await mkdir(join(temp,'transcripts'));
await writeFile(join(temp,'transcripts/big.json'),JSON.stringify({words,cuts:[],revision:'synthetic'}));

const server=spawn(PYTHON,[join(root,'server.py'),'--port',String(port),'--data-dir',temp],{cwd:root,windowsHide:true,stdio:'ignore'});
let browser;
try{
  await waitForApp(base,{tries:80});
  browser=await chromium.launch({headless:true});
  const page=await browser.newPage({viewport:{width:1440,height:960}}),errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  // Every read of the big file by the page's own code (not the video player's), with its range and size.
  const reads=[];
  page.on('response',async response=>{
    const request=response.request();if(request.resourceType()!=='fetch'||!request.url().includes('/media/big'))return;
    reads.push({range:request.headers().range||null,status:response.status(),bytes:Number(response.headers()['content-length']||0)});
  });
  // The local app asks the server every 4 s whether the open video's file changed, and plays the server's copy again
  // when the page plays anything else. Further down this check plays a chosen file in the local app (as online, where
  // there is no such refresh), which that refresh would undo part way through a build. So it is kept off: to the app,
  // the page is in a background tab.
  await page.addInitScript(()=>Object.defineProperty(document,'hidden',{get:()=>true}));
  // Every decode's rate is noted. While refuseStretches is set, the browser refuses sound read in stretches (frames in
  // ADTS, which start with FF F1) as one that cannot decode them does, and still decodes a whole file.
  await page.addInitScript(()=>{
    const Native=window.OfflineAudioContext;window.decodeRates=[];window.refuseStretches=false;
    window.OfflineAudioContext=class extends Native{
      constructor(...args){super(...args);window.decodeRates.push(this.sampleRate);}
      decodeAudioData(data,...rest){
        const head=new Uint8Array(data,0,2);
        if(window.refuseStretches&&head[0]===0xFF&&head[1]===0xF1)return Promise.reject(new DOMException('Unable to decode audio data','EncodingError'));
        return super.decodeAudioData(data,...rest);
      }
    };
  });
  // While heldPauses is a list, the pauses between stretches (a message, nextTask in cut-boundary.js) wait in it.
  await page.addInitScript(()=>{
    const Native=window.MessageChannel;window.heldPauses=null;
    window.MessageChannel=class extends Native{constructor(){super();const port=this.port2,post=port.postMessage.bind(port);port.postMessage=message=>window.heldPauses?window.heldPauses.push(()=>post(message)):post(message);}};
    window.releasePauses=()=>{const held=window.heldPauses||[];window.heldPauses=null;for(const post of held)post();};
  });
  // Every message the waveform shows while it builds.
  await page.addInitScript(()=>{window.statuses=[];addEventListener('DOMContentLoaded',()=>{const node=document.querySelector('#waveformStatus');new MutationObserver(()=>window.statuses.push(node.textContent)).observe(node,{childList:true,characterData:true,subtree:true});});});
  // The server cannot measure the loudness here (as online), so the waveform's decode supplies it.
  await page.route('**/api/loudness/**',route=>route.fulfill({status:503,body:''}));
  const onDisk=async()=>JSON.parse(await readFile(join(temp,'transcripts/big.json'),'utf8')).draftEdits||[];
  const word=i=>page.locator('.transcript-word').nth(i);
  await page.goto(base);await page.waitForSelector('.transcript-word');
  await page.waitForFunction(()=>document.querySelector('video').readyState>=1);

  // The waveform's pixels at a time, y px from the top or (a y below 0) above the middle line, on the whole video's view
  // (Escape lets go of a selection, which zooms in on it).
  const pixels=async(ms,y,width)=>{
    await page.keyboard.press('Escape');
    return page.evaluate(([ms,y,width])=>{
      const canvas=document.querySelector('#waveformCanvas'),scale=canvas.width/canvas.clientWidth,start=Number(canvas.dataset.startMs),end=Number(canvas.dataset.endMs);
      if(start!==0||end<69000)throw new Error(`the waveform shows ${start}-${end} ms, not the whole video`);
      const x=Math.round((ms-start)/(end-start)*canvas.width);
      // The middle line moves with the panel's height (draw in waveform-panel.js): read it from the height drawn now.
      const middle=(canvas.height/scale-32)/2+15,row=y<0?middle+y:y;
      return [...canvas.getContext('2d').getImageData(Math.max(0,x-(width>>1)),Math.round(row*scale),width,1).data];
    },[ms,y,width]);
  };
  // Bars at a time: any pixel of a bar 4 px above the middle line, which silence (a 1 px bar) never reaches and a
  // quarter of the loudest sound does.
  const barAt=async ms=>(await pixels(ms,-4,9)).some((value,i)=>i%4===3&&value>0);

  await page.evaluate(()=>{window.heldPauses=[];});
  await page.locator('#waveformToggle').click();
  await page.waitForFunction(()=>window.heldPauses?.length>0);
  // Held after the first stretch, about 20 s in: the bars are in on the left only, and it says how far it is.
  const first=await page.locator('#waveformStatus').innerText();
  const percent=Number(/^Building waveform… (\d+)%$/.exec(first)?.[1]);
  assert.ok(percent>20&&percent<40,`the first stretch is about 20 s of 70: "${first}"`);
  assert.equal(await barAt(9400),true,'bars at 9.4 s, in the part that is in');
  assert.equal(await barAt(45400),false,'no bars yet at 45.4 s');
  // The same in the lowest panel and in a tall one: the middle line lies elsewhere in each.
  const flex=value=>page.evaluate(value=>{document.querySelector('#waveformWrap').style.flex=value;},value);
  const drawnAt=height=>page.waitForFunction(height=>document.querySelector('#waveformCanvas').height===height,height);
  const usual=await page.evaluate(()=>document.querySelector('#waveformCanvas').height);
  for(const height of [82,300]){
    await flex(`0 0 ${height}px`);await drawnAt(height);
    assert.equal(await barAt(9400),true,`bars at 9.4 s in a panel of ${height} px`);
    assert.equal(await barAt(45400),false,`no bars yet at 45.4 s in a panel of ${height} px`);
  }
  await flex('');await drawnAt(usual);

  // A Delete now: in the part that is in, the cut goes by the sound; past it, by the word times, as with no loudness.
  const transcript={words};
  const fromWords=i=>removalBounds(transcript,wordSelection(words,i,i),durationMs,fps,null);
  // Word i sounds from i*1500 to i*1500+950 ms. A cut placed by the sound takes all of that and lands its edges in the
  // pauses, so it is not the cut the word times alone give (those cover the sound here too, with a fixed margin).
  const bySound=(cut,i,what)=>{
    const words=fromWords(i);
    assert.ok(cut&&cut.startMs<=i*1500&&cut.endMs>=i*1500+950,`${what} takes its whole sound: ${cut?.startMs}-${cut?.endMs}`);
    assert.notDeepEqual([cut.startMs,cut.endMs],[words.startMs,words.endMs],`${what} is placed by the sound, not by the word times`);
  };
  await word(3).click();await page.locator('.bar-delete').click();
  await page.waitForFunction(()=>document.querySelectorAll('.transcript-word.removed-word').length===1);
  await word(40).click();await page.locator('.bar-delete').click();
  await page.waitForFunction(()=>document.querySelectorAll('.transcript-word.removed-word').length===2);
  let cuts=await onDisk();
  const near=cuts.find(c=>c.wordIds[0]==='W3'),far=cuts.find(c=>c.wordIds[0]==='W40');
  bySound(near,3,'word 3\'s cut');
  assert.deepEqual([far.startMs,far.endMs],[fromWords(40).startMs,fromWords(40).endMs],'word 40\'s cut follows the word times while its sound is not in');

  // The rest comes in a stretch at a time, each further right. Late in it, a Delete on a word the bars already show goes
  // by the sound too: the loudness keeps up with the bars.
  const seen=[percent];let midway=null;
  for(;;){
    const done=await page.evaluate(()=>{window.releasePauses();window.heldPauses=[];return document.querySelector('#waveformCanvas').ariaBusy==='false';});
    if(done)break;
    await page.waitForFunction(()=>window.heldPauses?.length>0||document.querySelector('#waveformCanvas').ariaBusy==='false');
    const text=await page.locator('#waveformStatus').innerText(),match=/^Building waveform… (\d+)%$/.exec(text);
    if(!match)continue;
    seen.push(Number(match[1]));
    if(Number(match[1])>=80&&!midway){
      await word(33).click();await page.locator('.bar-delete').click();
      await page.waitForFunction(()=>document.querySelectorAll('.transcript-word.removed-word').length===3);
      midway=(await onDisk()).find(c=>c.wordIds[0]==='W33');
    }
  }
  bySound(midway,33,'word 33\'s cut, at 50 s with 60 s in,');
  await page.evaluate(()=>window.releasePauses());
  assert.ok(seen.length>=3&&seen.every((n,i)=>!i||n>seen[i-1]),`it fills in from left to right: ${seen.join(', ')}%`);
  assert.equal(await page.locator('#waveformStatus').innerText(),'','the waveform is built');
  assert.equal(await barAt(45400),true,'bars at 45.4 s once it is in');
  const statuses=await page.evaluate(()=>window.statuses);
  assert.ok(!statuses.some(text=>/smaller/i.test(text)),`no "use a smaller file" message: ${JSON.stringify([...new Set(statuses)])}`);
  const rates=await page.evaluate(()=>window.decodeRates);
  assert.ok(rates.length===4&&rates.every(rate=>rate===16000),`four stretches, each decoded at the loudness rate: ${rates}`);

  // The page read the index and, a stretch at a time, the part of the file its sound lies in: each read a range of
  // 4 MB at most, the media read through once at most, never the 3 GB.
  assert.ok(reads.length>3&&reads.every(read=>read.range&&read.status===206),`every read is a range: ${JSON.stringify(reads.slice(0,3))}`);
  const total=reads.reduce((n,read)=>n+read.bytes,0);
  assert.ok(reads.every(read=>read.bytes<=LONGEST_READ&&read.bytes===span(read.range).end-span(read.range).start),`no read is longer than 4 MB: ${reads.map(read=>mb(read.bytes))} MB`);
  const perStretch=stretchReads(reads.map(read=>span(read.range)),'from the server');
  assert.ok(total<=bytes.length+MB,`the media is read through once at most: ${mb(total)} MB of a file of 3 GB`);
  const measure=await page.context().newCDPSession(page);
  try{
    await measure.send('Performance.enable');
    const heap=(await measure.send('Performance.getMetrics')).metrics.find(m=>m.name==='JSHeapUsedSize')?.value;
    assert.ok(Number.isFinite(heap),'the page\'s memory is measured');
    assert.ok(heap<150*1024*1024,`the page holds little: ${(heap/1024/1024).toFixed(0)} MB`);
  }finally{await measure.detach();}

  // Reloading just the transcript keeps the waveform and its measurement when the server has no loudness.
  const updated=JSON.parse(await readFile(join(temp,'transcripts/big.json'),'utf8'));
  updated.label='Updated transcript';
  const [importer]=await Promise.all([page.waitForEvent('filechooser'),page.locator('#importTranscript').click()]);
  await importer.setFiles({name:'updated.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(updated))});
  await page.waitForFunction(()=>document.querySelector('#transcriptSummary').textContent.includes('Updated transcript'));
  assert.equal(await barAt(45400),true,'Import keeps the bars');
  assert.equal(await page.evaluate(()=>window.decodeRates.length),4,'Import does not read the file again');

  // With all of the sound in: click word 40 back, and its new Delete goes by the sound too.
  await word(40).click();
  await page.waitForFunction(()=>document.querySelectorAll('.transcript-word.removed-word').length===2);
  await word(40).click();await page.locator('.bar-delete').click();
  await page.waitForFunction(()=>document.querySelectorAll('.transcript-word.removed-word').length===3);
  cuts=await onDisk();const later=cuts.find(c=>c.wordIds[0]==='W40');
  bySound(later,40,'word 40\'s cut, once its sound is in,');
  // Its grey cut mark is on the waveform: the darker band above the bars.
  assert.deepEqual(await pixels((later.startMs+later.endMs)/2,18,1),[0x12,0x11,0x18,255],'the cut shows as a grey band');
  assert.deepEqual(await pixels(52400,18,1),[0,0,0,0],'and none where nothing is cut');

  // The sound read in stretches is the whole file's decode, sample for sample in time: compared on the small copy's
  // whole decode, no shift lines them up better, and the quiet and loud parts agree.
  const lineUp=await page.evaluate(async()=>{
    const m=await import('/mp4-audio.js'),{envelopeFromSamples}=await import('/cut-boundary.js'),rate=16000;
    const read=async(start,end)=>new Uint8Array(await (await fetch('/media/big',{headers:{Range:`bytes=${start}-${end-1}`}})).arrayBuffer());
    const size=Number((await fetch('/media/big',{headers:{Range:'bytes=0-0'}})).headers.get('Content-Range').split('/')[1]);
    const track=m.soundTrack(await m.readIndex(read,size)),total=Math.ceil(track.durationMs/1000*rate),out=new Float32Array(total);
    for(const [first,last] of m.stretches(track)){
      const {lead,drop,from,to}=m.placement(track,first,last,rate);
      const audio=await new OfflineAudioContext(1,1,rate).decodeAudioData((await m.adtsFile(track,lead,last,read)).buffer);
      out.set(audio.getChannelData(0).subarray(drop,drop+Math.min(to,total)-from),from);
    }
    const whole=(await new OfflineAudioContext(1,1,rate).decodeAudioData(await (await fetch('/media/small')).arrayBuffer())).getChannelData(0);
    const off=lag=>{let sum=0;for(let i=20000;i<1100000;i++)sum+=Math.abs(out[i]-whole[i+lag]);return sum;};
    const shifts=[-48,-16,-4,-1,1,4,16,48].map(lag=>off(lag)/off(0));
    const pause=async()=>{},a=await envelopeFromSamples([out],rate,{pause}),b=await envelopeFromSamples([whole.subarray(0,total)],rate,{pause});
    let differ=0;for(let i=0;i<a.db.length;i++)if((a.db[i]<a.threshold)!==(b.db[i]<b.threshold))differ++;
    return {shifts,differ,steps:a.db.length,size};
  });
  assert.ok(lineUp.size>PAD,'read from the big copy');
  assert.ok(lineUp.shifts.every(ratio=>ratio>1.5),`no shift lines them up better: ${lineUp.shifts.map(r=>r.toFixed(2))}`);
  assert.ok(lineUp.differ<lineUp.steps/1000,`quiet and loud agree on all but ${lineUp.differ} of ${lineUp.steps} steps`);

  // Online, the video is a file chosen on this computer, played from a blob: URL. The same 3 GB file, chosen that way:
  // a build stopped part way by the video changing leaves no bars and no stuck Delete, and a build to the end reads the
  // chosen file in small ranges too.
  const picker=await page.evaluateHandle(()=>{const input=Object.assign(document.createElement('input'),{type:'file',hidden:true});document.body.append(input);return input;});
  await picker.setInputFiles(big);
  await page.evaluate(()=>{
    const file=document.querySelector('input[type=file][hidden]').files[0];window.blobs=[URL.createObjectURL(file),URL.createObjectURL(file)];
    window.blobReads=[];window.failReads=null;const native=window.fetch;
    window.fetch=async(url,init)=>{
      const chosen=String(url).startsWith('blob:'),start=Number(/^bytes=(\d+)-/.exec(init?.headers?.Range||'')?.[1]);
      // failReads: [from, to), the part of the chosen file that cannot be read for now, as a disk that lets go would.
      const response=chosen&&window.failReads&&start>=window.failReads[0]&&start<window.failReads[1]?new Response('',{status:500}):await native(url,init);
      if(chosen)window.blobReads.push({range:init?.headers?.Range||null,status:response.status,bytes:Number(response.headers.get('Content-Length')||0)});
      return response;
    };
  });
  const play=async i=>{
    // readyState can change before the loadedmetadata handler starts the new build.
    await page.evaluate(i=>{
      const video=document.querySelector('video');
      video.addEventListener('loadedmetadata',()=>{window.loadedSource=video.currentSrc;},{once:true});
      video.src=window.blobs[i];
    },i);
    await page.waitForFunction(i=>window.loadedSource===window.blobs[i],i);
  };
  await page.evaluate(()=>{window.heldPauses=[];});
  await play(0);
  await page.waitForFunction(()=>window.heldPauses?.length>0);
  assert.match(await page.locator('#waveformStatus').innerText(),/^Building waveform… \d+%$/,'the chosen file builds a stretch at a time');
  await play(1);
  await page.waitForFunction(()=>window.heldPauses.length===2);
  await page.locator('#waveformToggle').click();
  const decodesBefore=await page.evaluate(()=>window.decodeRates.length);
  await page.evaluate(()=>window.releasePauses());
  // The stopped build gets its turn (the pause it was held in, then a few more tasks) and must do nothing with it.
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(()=>window.decodeRates.length),decodesBefore,'the stopped build decodes no further stretch');
  assert.ok(await page.locator('#seek').isVisible(),'Turning off during a build brings the timeline back');
  assert.equal(await page.locator('#waveformStatus').textContent(),'','a stopped build says nothing');
  await word(20).click();await page.locator('.bar-delete').click();
  await page.waitForFunction(()=>document.querySelectorAll('.transcript-word.removed-word').length===4);
  const stopped=(await onDisk()).find(c=>c.wordIds[0]==='W20');
  assert.deepEqual([stopped.startMs,stopped.endMs],[fromWords(20).startMs,fromWords(20).endMs],'a Delete after a stopped build is not held up, and goes by the word times');
  // A build that fails part way (TOOLS-481): the first stretch is read, then the file cannot be read (from the second
  // stretch's second read on). It says so, offers Retry and shows no bars. A Delete then follows the
  // word times, also in the first stretch: no cut is placed by sound the waveform does not show.
  // The cut shown for a chosen word (the two times below the waveform, which Hear cut plays around) keeps up with the
  // loudness: by the word times before the build, by the sound once the word's stretch is in, and by the word times
  // again when the build fails, so Delete always saves the cut that is shown.
  const shown=async()=>[Number(await page.locator('#waveformIn').inputValue()),Number(await page.locator('#waveformOut').inputValue())].map(seconds=>Math.round(seconds*1000));
  await word(5).click();
  assert.deepEqual(await shown(),[fromWords(5).startMs,fromWords(5).endMs].map(Math.round),'before the build, the cut shown for word 5 follows the word times');
  const saidBefore=await page.evaluate(part=>{window.failReads=part;window.heldPauses=[];return window.statuses.length;},[layout[0].end,moovAt]);
  await page.locator('#waveformToggle').click();
  await page.waitForFunction(()=>window.heldPauses?.length>0);
  const [soundStart,soundEnd]=await shown();
  bySound({startMs:soundStart,endMs:soundEnd},5,'word 5\'s cut as shown, once the first stretch is in,');
  await page.evaluate(()=>window.releasePauses());
  await page.waitForFunction(()=>!document.querySelector('#buildWaveform').hidden);
  assert.equal(await page.locator('#waveformStatus').innerText(),'Could not read part of the local video.','a build that cannot read on says so');
  const said=(await page.evaluate(()=>window.statuses)).slice(saidBefore).map(text=>/^Building waveform… (\d+)%$/.exec(text)?.[1]).filter(Boolean);
  assert.deepEqual(said,[String(percent)],`its first stretch had come in, and no more: ${said}%`);
  assert.equal(await page.locator('#buildWaveform').isVisible(),true,'Retry is offered');
  assert.equal(await page.locator('#waveformRange').isVisible(),true,'the chosen word\'s cut is still shown');
  const atDelete=await shown();
  assert.deepEqual(atDelete,[fromWords(5).startMs,fromWords(5).endMs].map(Math.round),`the cut shown for the chosen word follows the word times once the build has failed (it was ${soundStart}-${soundEnd} ms by the sound)`);
  await page.locator('.bar-delete').click();
  await page.waitForFunction(()=>document.querySelectorAll('.transcript-word.removed-word').length===5);
  const failed=(await onDisk()).find(c=>c.wordIds[0]==='W5');
  assert.deepEqual([failed.startMs,failed.endMs],[fromWords(5).startMs,fromWords(5).endMs],'a Delete after a failed build goes by the word times, as the waveform shows no sound');
  assert.deepEqual([failed.startMs,failed.endMs].map(Math.round),atDelete,'and saves the cut that was shown');
  // (Looked at last: the look lets go of the selection.)
  assert.equal(await barAt(9400),false,'and the bars of its first stretch are gone');
  // A word too short to cut by its word times (word 1) shows no cut and no Hear cut. Its cut appears when the first
  // stretch's loudness makes one, and goes again when that build fails: what is shown is what a Delete would do.
  const cutShown=async()=>[await page.locator('#waveformRange').isVisible(),await page.locator('#auditionWaveformCut').isEnabled()];
  await word(1).click();
  assert.deepEqual(await cutShown(),[false,false],'by the word times, word 1 is too short to cut: no cut is shown');
  await page.evaluate(()=>{window.heldPauses=[];});
  await page.locator('#buildWaveform').click();
  await page.waitForFunction(()=>window.heldPauses?.length>0);
  assert.deepEqual(await cutShown(),[true,true],'with its loudness in, word 1\'s cut is shown and can be heard');
  const [shortStart,shortEnd]=await shown();
  assert.ok(shortEnd-shortStart>=33&&shortStart<=2700&&shortEnd>=2760,`a cut of a frame or more, with word 1's whole sound: ${shortStart}-${shortEnd}`);
  await page.evaluate(()=>window.releasePauses());
  await page.waitForFunction(()=>!document.querySelector('#buildWaveform').hidden);
  assert.equal(await page.locator('#waveformStatus').innerText(),'Could not read part of the local video.','this build fails as the last one did');
  assert.deepEqual(await cutShown(),[false,false],'the build has failed: word 1 is too short to cut again, and no cut is shown');
  await page.evaluate(()=>{window.failReads=null;window.blobReads=[];});
  // A time being typed in a box below the waveform is not wiped by the stretches that come in while a word is chosen
  // (word 16, whose sound is in the second stretch): not by the stretch that moves its cut from the word times to the
  // sound, and not by the next one, which leaves the cut where it is. The typed time is taken when it is entered.
  // A view zoomed in beside the cut (Ctrl and scroll) is not pulled back to the cut when it moves.
  const nextStretch=async()=>{
    await page.evaluate(()=>{window.releasePauses();window.heldPauses=[];});
    await page.waitForFunction(()=>window.heldPauses?.length>0);
  };
  const byWords=[fromWords(16).startMs,fromWords(16).endMs].map(Math.round);
  await word(16).click();
  await page.evaluate(()=>{window.heldPauses=[];});
  await page.locator('#buildWaveform').click();
  await page.waitForFunction(()=>window.heldPauses?.length>0);
  assert.deepEqual(await shown(),byWords,'with the first stretch in, word 16\'s cut still follows the word times: its sound is further on');
  await page.locator('#waveformIn').selectText();await page.keyboard.type('23.9');
  const viewNow=()=>page.evaluate(()=>{const {startMs,endMs}=document.querySelector('#waveformCanvas').dataset;return [Number(startMs),Number(endMs)];});
  await page.locator('#waveformCanvas').hover();await page.keyboard.down('Control');
  for(let i=0;i<8;i++)await page.mouse.wheel(0,-600);
  await page.keyboard.up('Control');
  await page.waitForFunction(()=>{const {startMs,endMs}=document.querySelector('#waveformCanvas').dataset;return endMs-startMs<300;});
  const zoomed=await viewNow();
  await nextStretch();
  assert.ok((await shown())[1]>zoomed[1],`the cut's end, moved by this stretch, is outside the zoomed view (${zoomed})`);
  assert.deepEqual(await viewNow(),zoomed,'a zoomed view stays where it is when a stretch moves the cut');
  assert.equal(await page.locator('#waveformIn').inputValue(),'23.9','a time being typed is still in its box after the stretch that moved the cut');
  const endBySound=(await shown())[1];
  assert.ok(endBySound>=16*1500+950&&endBySound!==byWords[1],`the cut's other time has moved to the sound: ${endBySound} (by the words ${byWords[1]})`);
  await nextStretch();
  assert.equal(await page.locator('#waveformIn').inputValue(),'23.9','and after a stretch that left the cut where it was');
  assert.equal((await shown())[1],endBySound,'as is the cut\'s other time');
  await page.keyboard.press('Enter');
  assert.deepEqual(await shown(),[23900,endBySound],'the typed time is taken when it is entered');
  await page.evaluate(()=>window.releasePauses());
  await page.waitForFunction(()=>document.querySelector('#waveformCanvas').ariaBusy==='false',null,{timeout:120000});
  assert.deepEqual(await shown(),[23900,endBySound],'and stays to the end of the build');
  // Out of the box, so Escape lets go of the selection for the look at the bars, on the whole video again.
  await page.locator('#waveformIn').blur();await page.locator('#waveformZoom').selectOption('fit',{force:true});
  assert.equal(await barAt(45400),true,'the chosen file\'s bars, all the way in');
  const blobReads=await page.evaluate(()=>window.blobReads);
  assert.ok(blobReads.length>3&&blobReads.every(read=>read.range&&read.status===206),`the chosen file is read in ranges: ${JSON.stringify(blobReads.slice(0,3))}`);
  const blobTotal=stretchReads(blobReads.map(read=>span(read.range)),'from the chosen file').reduce((n,read)=>n+read,0);
  const allStatuses=await page.evaluate(()=>window.statuses);
  // Chooses another file and plays it, as online; returns once the build has ended, built or with a message.
  const choose=async path=>{
    await picker.setInputFiles(path);
    await play(await page.evaluate(()=>window.blobs.push(URL.createObjectURL(document.querySelector('input[type=file][hidden]').files[0]))-1));
  };
  const built=async()=>{
    await page.locator('#waveformCanvas[aria-busy=false]').waitFor({timeout:120000});
    return page.locator('#waveformStatus').innerText();
  };
  // The 3 GB file, when the browser refuses its sound in stretches, is not decoded whole (it is over 512 MB): it says
  // so, offers Retry, and a Delete follows the word times.
  await page.evaluate(()=>{window.refuseStretches=true;});
  const wholeReads=await page.evaluate(()=>window.blobReads.filter(read=>!read.range).length);
  await choose(big);
  assert.equal(await built(),'This browser could not read the audio. Try an MP4 review copy.','a big file the browser cannot read in stretches says so');
  assert.equal(await page.evaluate(()=>window.blobReads.filter(read=>!read.range).length),wholeReads,'and is not read whole');
  assert.equal(await page.locator('#buildWaveform').isVisible(),true,'Retry is offered');
  await word(14).click();await page.locator('.bar-delete').click();
  await page.waitForFunction(()=>document.querySelectorAll('.transcript-word.removed-word').length===6);
  const refused=(await onDisk()).find(c=>c.wordIds[0]==='W14');
  assert.deepEqual([refused.startMs,refused.endMs],[fromWords(14).startMs,fromWords(14).endMs],'a Delete after a refused build goes by the word times');
  // A file small enough to decode whole (the 70 MB copy) whose sound the browser refuses in stretches is decoded whole
  // instead, as before TOOLS-479 (TOOLS-481): the waveform builds, and a Delete is placed by the sound.
  await choose(small);
  assert.equal(await built(),'','a small file the browser cannot read in stretches builds its waveform from the whole file');
  await page.evaluate(()=>{window.refuseStretches=false;});
  assert.equal(await page.locator('#buildWaveform').isHidden(),true,'and Retry is hidden');
  assert.equal(await barAt(45400),true,'its bars, all the way in');
  await word(10).click();await page.locator('.bar-delete').click();
  await page.waitForFunction(()=>document.querySelectorAll('.transcript-word.removed-word').length===7);
  bySound((await onDisk()).find(c=>c.wordIds[0]==='W10'),10,'word 10\'s cut, on the whole file\'s decode,');
  // So is a small file whose index the page cannot read in stretches at all (a fragmented MP4, 70 MB): no stretch is
  // tried, the whole file is decoded, and its loudness places a Delete.
  const decodes=await page.evaluate(()=>window.decodeRates.length);
  await choose(fragmentedSmall);
  assert.equal(await built(),'','a small fragmented MP4 builds its waveform from the whole file');
  assert.equal(await page.evaluate(()=>window.decodeRates.length),decodes+1,'in one decode');
  assert.equal(await barAt(45400),true,'its bars, all the way in');
  await word(12).click();await page.locator('.bar-delete').click();
  await page.waitForFunction(()=>document.querySelectorAll('.transcript-word.removed-word').length===8);
  bySound((await onDisk()).find(c=>c.wordIds[0]==='W12'),12,'word 12\'s cut, on the fragmented file\'s decode,');
  // A 3 GB file whose sound cannot be read in stretches (here a fragmented MP4) says why and what to do instead.
  await choose(fragmented);
  assert.match(await built(),/fragmented.*Make a review copy of this video to build its waveform\./,'a file it cannot read says what to do');
  // One with no sound says only that: a review copy of it would have no sound either.
  await choose(silent);
  assert.equal(await built(),'This video has no sound track.','a video with no sound says so, and nothing more');
  assert.ok(!allStatuses.some(text=>/smaller|large/i.test(text)),`no "file too large" message: ${JSON.stringify([...new Set(allStatuses)])}`);
  assert.deepEqual(errors,[],'no page errors');
  console.log(`PASS: a 3 GB review copy with video of real weight builds its waveform in ${seen.length} stretches (${seen.join(', ')}%), reads ${mb(total)} MB of it in ${reads.length} reads of ${mb(Math.max(...reads.map(read=>read.bytes)))} MB at most (${perStretch.map(mb).join(', ')} MB a stretch, for ${layout.map(part=>mb(part.sound)).join(', ')} MB of sound), cuts on the part that is in, and lines up with the whole decode (${lineUp.differ} of ${lineUp.steps} loudness steps differ); chosen as a file, it stops cleanly part way, leaves no loudness behind when a read fails, and reads ${mb(blobTotal)} MB in ranges; a small file that cannot be read in stretches is decoded whole.`);
}finally{
  await browser?.close();server.kill();
  await rm(temp,{recursive:true,force:true});
}
