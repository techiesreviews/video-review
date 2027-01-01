import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {openBackend} from '../web/backend.js';
import {keptDrafts,sending,giveBack} from '../web/drafts.js';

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
    backend:{refresh:async()=>current,comments:()=>current},showLibrary(){},renderSyncState(){},
    async reloadIfChanged(){current=['saved'];},showChanges(list){drawn=list;}};
  await runInNewContext(section('async function refreshNotes','// Offline app')+';refreshNotes()',page);
  assert.deepEqual(drawn,['saved']);
});

/** The page's own start, library and comment box, on made-up elements. library, kept
 *  and remembered: what the page finds when it starts. open: gives another backend than this small one. type(): what a
 *  person can do, so nothing happens while the box is switched off. happens(): the page's own refresh, run as the browser does. */
function commentBoxPage({library=[],kept=[],remembered=null,open}={}){
  const html=readFileSync(new URL('../web/index.html',import.meta.url),'utf8'),elements={},classes=()=>({add(){},remove(){},toggle(){}});
  const $=id=>elements[id]??={value:'',textContent:'',hidden:false,disabled:false,style:{},classList:classes(),scrollHeight:0,replaceChildren(){},addEventListener(name,run){this[name]=run;}};
  $('#composer').inert=/<form id="composer"[^>]* inert>/.test(html);
  const nothing=()=>{},notes=[],store={videos:library.map(id=>({id,title:id,label:id,durationMs:1000,fps:30})),fail:null};
  const backend={mode:'browser',load:async()=>{},refresh:async()=>notes,comments:()=>notes,videos:()=>store.videos,media:async()=>({url:'media'}),
    async addVideo({title}){if(store.fail)throw Error(store.fail);const v={id:title,title,label:title,durationMs:1000,fps:30};store.videos.push(v);return v;}};
  const settings=new Map([['techies-review-video',remembered]]),happens={},panelSaw=[],saves=[],words=kept.map(([videoId,text])=>({videoId,sent:null,tried:null,timeChosen:false,kept:{text,labels:[],start:null,end:null,ranged:false,leftAt:0,file:'',error:''}}));
  const page={$,backend:null,videos:[],notes:[],active:null,presented:0,explicitTime:0,pinnedStart:null,pinnedEnd:null,lastSnapshot:'',pendingAdd:null,pendingSeek:null,announceReload:false,
    inDemo:false,settingsStore:{getItem:key=>settings.get(key)??null,setItem:(key,value)=>settings.set(key,value)},draftLabels:{children:[]},editors:new Map(),strayNotes:[],
    document:{hidden:false,querySelectorAll:()=>[],body:{dataset:{}},addEventListener(name,run){happens[name]=run;}},setInterval(run,every){happens[every]=run;},performance:{getEntriesByType:()=>[]},
    video:{pause:nothing,load:nothing,removeAttribute:nothing},panels:{need:nothing},libraryPanel:{setActive:nothing},transcriptPanel:{load:v=>panelSaw.push(v?.id),bringBack:()=>panelSaw.push('words'),holds:()=>false,unsavedNotes:[],requests:()=>[],refreshAgentStatus:async()=>{}},draftStore:{claim:async()=>({comments:words}),save:drafts=>saves.push(drafts.comments.map(own=>own.kept.text).join())},clearTimeout,
    openBackend:open??(async()=>backend),versionsOf:()=>[],BOXES:['comment'],newestVideos:list=>[...list].reverse(),el:()=>({}),chosenLabels:()=>[],hasWords:()=>false,pressLabels:nothing,currentMs:()=>0,reviewStamp:v=>v.id,
    probe:async()=>({durationMs:1000}),savedLabel:()=>'Saved',setTimeout:nothing,gate:title=>{$('#gate').hidden=false;$('#gateTitle').textContent=title;},showToastError:nothing,offerMedia:nothing,sending,giveBack,startMs:()=>0};
  for(const name of ['renderVersions','renderDuration','renderTime','renderStamp','drawNotes','closeIdle','reportView','setNotes','reloadIfChanged','seekWhenReady','aiActivity','play','rebindActive','chooseVideoForBackend','toast','reviewContext','demoBackend','renderAgent'])page[name]=nothing;
  page.showWords=()=>page.transcriptPanel.load(page.active);
  $('#addDialog').showModal=nothing;
  runInNewContext([section('/** Words, labels or a time for a comment','/** The comment is saved'),section('function resetComposer','function markStart'),section('/** Words whose save may have landed','/** Puts the words typed'),section('async function submit','// Comments'),section('function showError','const SAVED'),section('/** Shows the library after','// Video versions'),section('function syncVideos','// Keeps the open version'),
    section('function showEmpty','// The person may go on'),section('async function addFile','// Agent connection'),section('async function init','init().finally'),
    section('let draftsBack=false',"for(const name of ['input'"),section('let notesRefresh=null','function toast'),section('let wanted=null','// The agent replaced the open'),section("document.addEventListener('visibilitychange',()=>{if(!document.hidden&&backend)",'setInterval(()=>document'),
    ].join('\n').replace(/^/,section('const newComposer=','let composer=')+'\nvar composer=newComposer();function pin(){}\n'),page);
  const box=$('#noteText');
  return {page,backend,store,happens,panelSaw,saves,start:()=>page.init(),words:()=>box.value,canType:()=>!$('#composer').inert,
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
  const p=commentBoxPage({library:['one'],kept:[['one','Kept']]});
  assert.equal(p.canType(),false);await p.start();
  assert.equal(p.words(),'Kept');assert.equal(p.canType(),true);
  const empty=commentBoxPage({kept:[['one','Kept']]});await empty.start();assert.equal(empty.canType(),false);
  empty.restore('one');assert.equal(empty.words(),'Kept','also when its video comes back later');
});

test('An empty library has the kept words back at the start of the page, not only at the first import',async()=>{
  const p=commentBoxPage({kept:[['one','Kept']]}),times=()=>p.panelSaw.filter(what=>what==='words').length;await p.start();
  assert.equal(times(),1,'back before any video comes in');
  assert.equal(p.canType(),false);assert.equal(p.words(),'');
  p.page.keepDrafts();assert.deepEqual(p.saves,['Kept'],'they stay kept for the next reload');
  p.restore('one');assert.equal(times(),1,'the import does not bring them back again');
  assert.equal(p.words(),'Kept');assert.equal(p.canType(),true);
});

const localVideo=id=>({id,title:id,label:id,durationMs:1000,fps:30});
/** The app on this computer, with the real reads of its library. The first one waits for answer(), or for answer(false):
 *  then it fails. asked: an agent's request to open a video. videos: the library, which a test can change. app.down: later
 *  reads fail too. */
async function slowStart(t,options,asked={},videos=['one','two'].map(localVideo)){
  const first=Promise.withResolvers();let reads=0;
  const app={'/api/local':{local:true},'/api/videos':videos,'/api/comments':{comments:[]},'/api/view-request':asked};
  t.mock.method(globalThis,'fetch',async(route,{method}={})=>{if(method)throw Error('No answer');if(route==='/api/videos'&&(reads++?app.down:!await first.promise))throw Error('No answer');return {ok:true,status:200,json:async()=>structuredClone(app[route])};});
  const p=commentBoxPage({...options,open:openBackend}),started=p.start(),settle=()=>new Promise(done=>setTimeout(done,5));await settle();
  assert.equal(p.page.active,null,'the page still starts');
  return {...p,app,settle,async refresh(){p.happens[4000]();await settle();},async answer(ok=true){first.resolve(ok);await started;await settle();}};
}
const kept=[['one','About one'],['two','About two']];

for(const [trigger,what] of [['visibilitychange','a return to the tab'],[4000,'the refresh every four seconds']])for(const remembered of ['one','two'])
  test(`Words kept for a reload survive ${what} while the page starts, with video ${remembered} open before`,async t=>{
    const p=await slowStart(t,{kept,remembered});
    p.happens[trigger]();await p.settle();
    const typed=p.type(' and more');
    await p.answer();
    assert.equal(p.page.active.id,remembered);
    for(const [id,text] of kept){p.open(id);assert.equal(p.words(),id===remembered&&typed?text+' and more':text);}
    assert.equal(p.canType(),true);assert.equal(p.panelSaw[0],'words','the text panel has its words before it shows a video');
  });

const shown=p=>Object.fromEntries([['video',p.page.active?.id??null],['words',p.words()],['on',p.canType()],...['saveState','error','gateTitle'].map(id=>[id,p.page.$('#'+id).textContent])]);
const EMPTY={video:null,words:'',on:false,saveState:'Saved',error:'',gateTitle:'Review a video from your computer'};
// Every order in which the start and the refreshes can end. The start answers, or fails; a refresh answers, or fails.
for(const order of [['start'],['start','refresh'],['refresh','start'],['no refresh','start'],['no refresh','refresh','start'],['refresh','no start'],['no refresh','refresh','no start'],
  ['no start','refresh'],['no start','no refresh','refresh'],['refresh','refresh','no start','refresh'],['no start','refresh','refresh']]){
  const play=async p=>{for(const step of order){
    if(step.endsWith('start'))await p.answer(step==='start');
    else{p.app.down=step.startsWith('no');await p.refresh();}
  }};
  test(`An empty library says so and brings the kept words back once, when it goes: ${order.join(', ')}`,async t=>{
    const videos=[],p=await slowStart(t,{kept,remembered:'one'},{},videos);await play(p);
    assert.deepEqual(shown(p),EMPTY);assert.equal(p.panelSaw.filter(what=>what==='words').length,1);
    videos.push(localVideo('one'));p.app.down=false;await p.refresh();
    assert.deepEqual(shown(p),{...EMPTY,video:'one',words:'About one',on:true});
  });
  test(`A library with videos opens the one from before with its words, when it goes: ${order.join(', ')}`,async t=>{
    const p=await slowStart(t,{kept,remembered:'one'});await play(p);
    assert.deepEqual(shown(p),{video:'one',words:'About one',on:true,saveState:'Saved',error:'',gateTitle:''});
    assert.equal(p.panelSaw.filter(what=>what==='words').length,1);
  });
}
for(const ok of [true,false])
  test(`A comment that fails to save still says so after the start ${ok?'answers':'fails'} late`,async t=>{
    const p=await slowStart(t,{remembered:'one'});await p.refresh();
    p.type('About one');await p.page.submit();const before=shown(p);
    assert.equal(before.saveState,'Not saved');assert.equal(before.words,'About one');assert.ok(before.error);
    await p.answer(ok);assert.deepEqual(shown(p),before);
    await p.refresh();assert.deepEqual(shown(p),before);
  });

test('A start that fails says so until a refresh reads the library, also when an agent asks for a video',async t=>{
  const p=await slowStart(t,{kept,remembered:'one'},{id:'ask',videoId:'two',createdAt:new Date().toISOString()},[]);
  await p.answer(false);p.app.down=true;await p.refresh();
  assert.equal(p.page.$('#loading').textContent,'Could not open the review library.');assert.ok(shown(p).error);
  assert.equal(shown(p).saveState,'');assert.equal(shown(p).gateTitle,'');assert.deepEqual(p.panelSaw,[]);
  p.app.down=false;await p.refresh();assert.deepEqual(shown(p),EMPTY);
});

test('A video that an agent opens while the page starts stays open',async t=>{
  const p=await slowStart(t,{remembered:'one'},{id:'ask',videoId:'two',createdAt:new Date().toISOString()});
  p.happens.visibilitychange();await p.settle();assert.equal(p.page.active.id,'two');
  await p.answer();assert.equal(p.page.active.id,'two');
});

test('An agent’s request while the page starts waits for the person when words were kept',async t=>{
  const p=await slowStart(t,{kept,remembered:'one'},{id:'ask',videoId:'two',createdAt:new Date().toISOString()});
  p.happens.visibilitychange();await p.settle();await p.answer();
  assert.equal(p.page.active.id,'one');assert.equal(p.words(),'About one');assert.equal(p.page.$('#agentWants').hidden,false);
});

test('Kept words come back when the first read fails and a later one shows the videos',async t=>{
  const p=await slowStart(t,{kept,remembered:'one'});await p.answer(false);
  assert.equal(p.canType(),false);p.happens[4000]();await p.settle();
  assert.equal(p.page.active.id,'one');assert.equal(p.canType(),true);assert.equal(p.words(),'About one');p.open('two');assert.equal(p.words(),'About two');
});

test('Nothing is saved over the kept words before the library is read, also when the first read fails',async t=>{
  const p=await slowStart(t,{kept,remembered:'one'});
  p.page.keepDrafts();await p.answer(false);p.page.keepDrafts();
  assert.deepEqual(p.saves,[]);assert.equal(p.panelSaw.includes('words'),false);
  p.happens[4000]();await p.settle();p.page.keepDrafts();
  assert.equal(p.saves.length,1);for(const [,text] of kept)assert.ok(p.saves[0].includes(text),p.saves[0]);
});

for(const stored of [undefined,'0','false','""'])
  test(`Words typed after the page starts survive every reload, with ${stored??'nothing'} stored before`,async()=>{
    const tab=new Map(stored===undefined?[]:[['words',stored]]),storage={getItem:key=>tab.get(key)??null,setItem:(key,value)=>tab.set(key,value),removeItem:key=>tab.delete(key)};
    const load=async()=>{const p=commentBoxPage({library:['one']});p.page.draftStore=keptDrafts(storage,'words');await p.start();return p;};
    let expected='';const times=[];
    for(const more of ['First',' second',' third']){
      const p=await load();assert.equal(p.words(),expected);
      p.type(more);expected+=more;p.page.keepDrafts();
      p.page.startWithWords();p.page.syncVideos();
      assert.equal(p.words(),expected);times.push(p.panelSaw.filter(what=>what==='words').length);
    }
    assert.equal((await load()).words(),'First second third');assert.deepEqual(times,[1,1,1],'brought back once in every page');
  });

test('Nothing is brought back or saved before the page knows which words are its own',async()=>{
  const p=commentBoxPage({library:['one'],kept:[['one','Kept']]}),claimed=Promise.withResolvers(),claim=p.page.draftStore.claim;
  p.page.draftStore.claim=async()=>{await claimed.promise;return claim();};
  const started=p.start();p.page.startWithWords();p.page.keepDrafts();
  assert.deepEqual(p.saves,[]);assert.deepEqual(p.panelSaw,[]);assert.equal(p.canType(),false);
  claimed.resolve();await started;assert.equal(p.words(),'Kept');
});

test('A comment that fails to save after the last video is removed comes back with its video, and says why',async()=>{
  const p=commentBoxPage({library:['one']}),answer=Promise.withResolvers();p.backend.apply=()=>answer.promise;await p.start();
  p.type('About one');const sent=p.page.submit();
  p.remove('one');assert.equal(p.words(),'');assert.equal(p.canType(),false);
  answer.reject(Error('No answer'));await sent;
  assert.equal(p.words(),'');assert.equal(p.page.$('#error').textContent,'');
  p.restore('one');assert.equal(p.words(),'About one');assert.equal(p.page.$('#error').textContent,'No answer');
});

test('Hosted, an agent’s request during the start waits, and every video has its kept words',async()=>{
  const p=commentBoxPage({library:['one','two'],kept,remembered:'one'}),loaded=Promise.withResolvers();p.backend.load=()=>loaded.promise;
  const started=p.start();await new Promise(setImmediate);assert.equal(p.page.active,null,'the page still starts');
  assert.equal(await p.page.openFromAgent({videoId:'two'}),'waiting');
  loaded.resolve();await started;
  assert.equal(p.page.active.id,'one');assert.equal(p.page.$('#agentWants').hidden,false);
  for(const [id,text] of kept){p.open(id);assert.equal(p.words(),text);}
});
