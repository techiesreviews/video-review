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
