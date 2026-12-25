// Preview cuts a person made are never lost or silently replaced: two tabs on one video, and an agent that sends the
// words again. Every case runs hosted and against the local app, at desktop and phone width, on a small made-up review.
// Run: node tests/cuts-stay-browser.mjs (needs Playwright and Python).
// CUTS_FILTER=<part of a name> runs those cases only; CUTS_SHOTS=<folder> saves pictures, light and dark.
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {closeAll,hosted,local,pause,until,words} from './review-pages.mjs';

const shots=process.env.CUTS_SHOTS;if(shots)await mkdir(shots,{recursive:true});
const jobs=[];
function check(name,modes,run){if(!process.env.CUTS_FILTER||name.includes(process.env.CUTS_FILTER))for(const mode of modes)for(const width of [1440,390])jobs.push({name,mode,width,run});}
const both=[hosted,local];
const showText=async(page,width)=>{if(width===390)await page.locator('.panel[data-on] [data-tab=text]').click();await page.locator('.transcript-word').first().waitFor();};
const word=(page,i)=>page.locator('.transcript-word').nth(i),struck=page=>page.locator('.transcript-word.removed-word').evaluateAll(nodes=>nodes.map(n=>n.textContent.trim()));
const cutWord=async(page,i)=>{await word(page,i).click();await page.locator('.bar-delete').click();};
const shows=(page,...texts)=>until(`struck through: ${texts}`,async()=>String(await struck(page))===String(texts));
const held=async review=>(await review.cuts()).flatMap(e=>e.wordIds).sort();
const shot=async(page,name,width)=>{if(!shots)return;for(const scheme of ['light','dark']){await page.emulateMedia({colorScheme:scheme});await pause(250);await page.screenshot({path:join(shots,`${name}-${width}-${scheme}.png`)});}};

check('a tab that has not heard of a cut saves its own next to it',both,async(review,width)=>{
  const {page}=review,behind=await review.other({deaf:true});await showText(behind,width);
  await cutWord(page,0);await shows(page,'word0');assert.deepEqual(await struck(behind),[]);
  await cutWord(behind,2);await shows(behind,'word0','word2');
  assert.deepEqual(await held(review),['W0','W2']);
  if(review.mode==='local')await shows(page,'word0','word2'); // The deaf hosted tab does not tell the others either.
  // Undo takes back this tab's own cut, and leaves the other one.
  await behind.keyboard.press('Control+z');await shows(behind,'word0');assert.deepEqual(await held(review),['W0']);
});
check('a cut made in another tab shows here, and the words being typed stay',both,async(review,width)=>{
  const {page}=review,tab=await review.other();await showText(tab,width);
  await word(tab,3).click();await tab.locator('#transcriptNote').fill('Half a request');
  await cutWord(page,0);await shows(tab,'word0');
  assert.equal(await tab.locator('#transcriptNote').inputValue(),'Half a request');
  assert.deepEqual(await tab.locator('.transcript-word.selected').allTextContents().then(all=>all.map(t=>t.trim())),['word3']);
});
check('the same words cut in both tabs are one cut, and the second tab says so',both,async(review,width)=>{
  const {page}=review,behind=await review.other({deaf:true});await showText(behind,width);
  await cutWord(page,1);await shows(page,'word1');
  await cutWord(behind,1);await shows(behind,'word1');
  await behind.getByText('Not saved: the cuts changed elsewhere. They show here now.').waitFor();await shot(behind,'cuts-changed',width);
  assert.deepEqual(await held(review),['W1']);
  assert.equal((await review.saved()).filter(c=>c.status==='open'&&c.editRequest?.type==='remove').length,1,'one open note asks for one cut');
});
check('an agent that sends the same words again leaves the cuts',both,async(review,width)=>{
  const {page}=review;await cutWord(page,1);await shows(page,'word1');
  assert.equal((await review.sendWords({words,cuts:[],revision:'again'})).ok,true);await pause(500);
  assert.deepEqual(await held(review),['W1']);await shows(page,'word1');
  const cleared=await review.sendWords({words,cuts:[],revision:'cleared',draftEdits:[]});
  assert.equal(cleared.ok,false);assert.match(cleared.error??cleared.said,/preview cuts that are saved now/);
  assert.deepEqual(await held(review),['W1']);
  assert.equal((await review.sendWords({words,cuts:[],revision:'cleared',draftEdits:[],draftEditsWas:await review.cuts()})).ok,true);
  await shows(page);assert.deepEqual(await held(review),[]);
});

check('a transcript file without cuts leaves the ones made here, and one that would remove them says so',both,async(review,width)=>{
  const {page}=review;await cutWord(page,1);await shows(page,'word1');
  const bring=async transcript=>{const chooser=page.waitForEvent('filechooser');await page.locator('#importTranscript').evaluate(n=>n.click());await (await chooser).setFiles({name:'words.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(transcript))});};
  await bring({words:words.map(w=>({...w,text:w.text+'!'})),cuts:[],revision:'file'});await shows(page,'word1!');assert.deepEqual(await held(review),['W1']);
  await bring({words,cuts:[],revision:'cleared',draftEdits:[]});await page.locator('#toast.error.show').getByText('This file would remove cuts made here.').waitFor();await shot(page,'import-refused',width);
  assert.deepEqual(await held(review),['W1']);await shows(page,'word1!');
});

check('a cut or an Undo made while a new render with the same words came in is not saved on it, and the page says so',both,async(review,width)=>{
  const behind=await review.other({deaf:true}),refused=behind.getByText('Not saved: the words changed elsewhere. Try again.');await showText(behind,width);
  await cutWord(behind,0);await shows(behind,'word0');await review.newRender();
  await behind.keyboard.press('Control+z');await refused.waitFor();await shot(behind,'new-render',width);
  assert.deepEqual(await held(review),['W0']);await shows(behind,'word0');
  await behind.keyboard.press('Control+z');await shows(behind);assert.deepEqual(await held(review),[]);
  if(review.mode==='local')return; // There the note of a cut is refused first, with words of its own.
  await review.newRender();await cutWord(behind,1);await refused.waitFor();assert.deepEqual(await held(review),[]);
  await behind.locator('.bar-delete').click();await shows(behind,'word1');assert.deepEqual(await held(review),['W1']);
});

let failed=0;
async function work(){for(let job;job=jobs.shift();){
  const {name,mode,width,run}=job,label=`${name}, ${mode===hosted?'hosted':'on this computer'}, at ${width}`;let review;
  try{review=await mode(width,'light');await showText(review.page,width);await run(review,width);assert.deepEqual(review.errors,[]);console.log(`PASS ${label}`);}
  catch(error){failed++;console.log(`FAIL ${label}: ${error.message.split('\n').slice(0,6).join(' ')}`);}
  finally{await review?.close();}
}}
await Promise.all(Array.from({length:6},work));
await closeAll();
console.log(`RESULT: ${failed?'FAILED':'ok'} cuts-stay-browser ${failed} failed`);
process.exitCode=failed?1:0;
