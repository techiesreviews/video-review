import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const source=readFileSync(new URL('../web/app.js',import.meta.url),'utf8');
const section=(start,end)=>source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)));

test('Try again reads local video details and loads the replacement',async()=>{
  let action,label,played,reads=0;
  const active={id:'cut',durationMs:1000,fps:30};
  const page={active,mediaStamp:JSON.stringify,video:{duration:2,pause(){},removeAttribute(){},load(){}},short:String,
    gate(title,text,button,click){label=button;action=click;},
    backend:{mode:'local',async refresh(){reads++;},async media(){return {url:'replacement'};}},
    syncVideos(){active.durationMs=2000;},play(url){played=url;}};
  const check=runInNewContext(section('let wrongLength=','function seekWhenReady')+';syncDuration',page);
  assert.equal(check(),false);
  assert.equal(label,'Try again');
  await action();
  assert.equal(reads,1);
  assert.equal(played,'replacement');
  assert.equal(check(),true);
  page.backend.mode='browser';active.durationMs=1000;
  check();
  assert.equal(label,'Choose updated video…');
});

test('Escape closes Add after an earlier confirmation',async()=>{
  let close,added=0;
  const dialog={returnValue:'',showModal(){},addEventListener(event,fn){close=fn;}};
  const page={pendingAdd:null,$:id=>id==='#addDialog'?dialog:{value:''},probe:async()=>({durationMs:1000}),
    backend:{async addVideo(){return {id:++added};}},syncVideos(){},selectVideo(){},toast(){}};
  const add=runInNewContext(section('async function addFile','// Agent connection')+';addFile',page);
  await add({file:{name:'one.mp4',type:'video/mp4'}});
  dialog.returnValue='add';
  await close();
  assert.equal(added,1);
  await add({file:{name:'two.mp4',type:'video/mp4'}});
  await close(); // Escape can leave the last return value in place.
  assert.equal(added,1);
});

test('refresh draws the latest comments after the player finishes loading',async()=>{
  let drawn,current=['before'];
  const page={viewStale:false,requestPoll:true,agentRefresh:true,reviewStale:false,
    backend:{refresh:async()=>current,comments:()=>current},syncVideos(){},renderSyncState(){},
    async reloadIfChanged(){current=['saved'];},showChanges(list){drawn=list;}};
  await runInNewContext(section('async function refreshNotes','// Offline app')+';refreshNotes()',page);
  assert.deepEqual(drawn,['saved']);
});

/** The page's own start, library and comment box, on made-up elements. library: the videos at the start. loading() runs
 *  while the library loads. type(): what a
 *  person can do, so nothing happens while the box is switched off. */
function commentBoxPage({library=[],kept={},loading=()=>{}}={}){
  const html=readFileSync(new URL('../web/index.html',import.meta.url),'utf8'),elements={},classes=()=>({add(){},remove(){},toggle(){}});
  const $=id=>elements[id]??={value:'',textContent:'',hidden:false,disabled:false,style:{},classList:classes(),scrollHeight:0,replaceChildren(){},addEventListener(name,run){this[name]=run;}};
  $('#composer').inert=/<form id="composer"[^>]* inert>/.test(html);
  const nothing=()=>{},notes=[],store={videos:library.map(id=>({id,title:id,label:id,durationMs:1000,fps:30})),fail:null};
  const backend={mode:'browser',load:async()=>loading(page),comments:()=>notes,videos:()=>store.videos,media:async()=>({url:'media'}),
    async addVideo({title}){if(store.fail)throw Error(store.fail);const v={id:title,title,label:title,durationMs:1000,fps:30};store.videos.push(v);return v;}};
  const page={$,backend:null,videos:[],notes:[],active:null,presented:0,explicitTime:0,pinnedStart:null,pinnedEnd:null,lastSnapshot:'',pendingAdd:null,pendingSeek:null,announceReload:false,turn:0,wanted:null,
    draftsBack:false,viewStale:false,inDemo:false,settingsStore:null,draftLabels:{children:[]},document:{querySelectorAll:()=>[],body:{dataset:{}}},performance:{getEntriesByType:()=>[]},
    video:{pause:nothing,load:nothing,removeAttribute:nothing},panels:{need:nothing},libraryPanel:{setActive:nothing},transcriptPanel:{load:nothing},draftStore:{claim:async()=>kept},
    openBackend:async()=>backend,newestVideos:list=>[...list].reverse(),el:()=>({}),chosenLabels:()=>[],pressLabels:nothing,currentMs:()=>0,reviewStamp:v=>v.id,
    bringDraftsBack({comments=[]}){for(const {videoId,text} of comments)page.composersOf().set(videoId,{sent:null,tried:null,timeChosen:false,kept:{text,labels:[],start:null,end:null,ranged:false,leftAt:0,file:'',error:''}});},
    probe:async()=>({durationMs:1000}),savedLabel:()=>'',setSaveState:nothing,showToastError:nothing,offerMedia:nothing};
  for(const name of ['renderVersions','renderDuration','renderTime','renderStamp','drawNotes','closeIdle','showWords','reportView','showWanted','gate','play','rebindActive','chooseVideoForBackend','toast','showError','demoBackend','loadNotes','renderSyncState','renderAgent','openFromAgent'])page[name]=nothing;
  $('#addDialog').showModal=nothing;
  runInNewContext([section('/** Words, labels or a time for a comment','/** The comment is saved'),section('function resetComposer','function markStart'),section('function syncVideos','// Keeps the open version'),
    section('function showEmpty','// The person may go on'),section('async function addFile','// Agent connection'),section('async function init','init().finally'),
    'function composersOf(){return composers;}'].join('\n').replace(/^/,section('const newComposer=','let composer=')+'\nvar composer=newComposer();function pin(){}\n'),page);
  const box=$('#noteText');
  return {page,store,start:()=>page.init(),words:()=>box.value,canType:()=>!$('#composer').inert,
    type(text){if($('#composer').inert)return false;box.value+=text;return true;},
    async add(id,{cancel=false,meanwhile=()=>{}}={}){await page.addFile({file:{name:id,type:'video/mp4'}});$('#addTitle').value=id;$('#addDialog').returnValue=cancel?'cancel':'add';const adding=$('#addDialog').close();meanwhile();await adding;},
    open:id=>page.selectVideo(id),remove(id){store.videos=store.videos.filter(v=>v.id!==id);page.syncVideos();},restore(id){store.videos.push({id,title:id,label:id,durationMs:1000,fps:30});page.syncVideos();}};
}

test('Words typed around the first video are never lost: the comment box is off until a video is open',async()=>{
  const p=commentBoxPage();
  assert.equal(p.canType(),false,'off while the page starts');
  await p.start();
  const before=p.type('Before Add');
  await p.add('one',{meanwhile:()=>p.type(' while adding')});
  if(before)assert.equal(p.words(),'Before Add while adding','what the box took is still there');
  assert.equal(before,false,'off in an empty library');
  assert.equal(p.words(),'');
  assert.equal(p.type('About one'),true,'on as soon as the video is open');
});

test('The comment box stays off after an Add that is cancelled or fails',async()=>{
  const p=commentBoxPage();await p.start();
  await p.add('one',{cancel:true});assert.equal(p.type('x'),false,'cancelled');
  p.store.fail='That file cannot be read.';await p.add('one');assert.equal(p.type('x'),false,'failed');
  p.store.fail=null;await p.add('one');assert.equal(p.type('x'),true);
});

test('The comment box stays on for the open video while another one is added, and keeps its words with it',async()=>{
  const p=commentBoxPage({library:['one']});await p.start();
  await p.add('two',{meanwhile:()=>assert.equal(p.type('About one'),true)});
  assert.equal(p.page.active.id,'two');assert.equal(p.words(),'','the new video starts with an empty box');assert.equal(p.canType(),true);
  p.open('one');assert.equal(p.words(),'About one');
});

test('Removing the last video switches the comment box off, and its words come back with it',async()=>{
  const p=commentBoxPage({library:['one']});await p.start();p.type('About one');
  p.remove('one');assert.equal(p.words(),'');assert.equal(p.type('About nothing'),false);
  p.restore('one');assert.equal(p.words(),'About one');assert.equal(p.canType(),true);
});

test('Words kept for a reload are back before the comment box is on',async()=>{
  const p=commentBoxPage({library:['one'],kept:{comments:[{videoId:'one',text:'Kept'}]}});
  assert.equal(p.canType(),false);await p.start();
  assert.equal(p.words(),'Kept');assert.equal(p.canType(),true);
});

test('A video that shows while the page still starts does not switch the comment box on',async()=>{
  let during;const p=commentBoxPage({library:['one'],loading:page=>{page.syncVideos();during=[page.active.id,p.canType()];}});
  await p.start();assert.deepEqual(during,['one',false]);assert.equal(p.canType(),true);
});
