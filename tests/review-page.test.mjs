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

test('a background library update leaves an empty player empty',()=>{
  let opened=false;
  const page={backend:{videos:()=>[{id:'new'}]},active:null,videos:[],newestVideos:list=>list,
    $:()=>({replaceChildren(){}}),el:()=>({}),selectVideo(){opened=true;}};
  runInNewContext(section('function syncVideos','// Keeps the open version')+';syncVideos()',page);
  assert.equal(opened,false);
});
