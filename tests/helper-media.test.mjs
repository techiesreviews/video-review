import test from 'node:test';
import assert from 'node:assert/strict';
import {createHelperClient,DEFAULT_HELPER_URL} from '../web/suite/video-folder.js';
import {discoverRenders,readRenderTranscript,saveRender,setVideoSource} from '../web/backend.js';

const item={name:'My cut.mp4',relPath:'04 Edit project/My cut.mp4',size:100,mtimeMs:123,transcriptRel:'04 Edit project/My cut.words.json'};
const words=[{id:'W1',text:'Hello',startMs:0,endMs:500}];
const client=createHelperClient({fetchImpl:async url=>{
  const {pathname,searchParams}=new URL(url);
  if(pathname==='/api/videos/a%20b/media')return Response.json({items:[
    item,{...item,relPath:'01 Final/My cut.mp4'},{...item,relPath:'06 Source recordings/My cut.mp4'}
  ]});
  assert.equal(pathname,'/api/videos/a%20b/file');
  assert.equal(searchParams.get('rel'),item.transcriptRel);
  return Response.json({words});
}});

test('only edit and final renders appear, with distinct identities and encoded stream paths',async()=>{
  const renders=await discoverRenders(client,'a b');
  assert.equal(renders.length,2);
  assert.notEqual(renders[0].id,renders[1].id);
  assert.equal(renders[0].url,DEFAULT_HELPER_URL+'/api/videos/a%20b/media-stream?rel=04%20Edit%20project%2FMy%20cut.mp4');
});

test('set anonymous CORS before streaming and clear it before both local sources',()=>{
  const requests=[];
  const video={removeAttribute(name){assert.equal(name,'crossorigin');this.crossOrigin=null;},
    set src(url){requests.push([url,this.crossOrigin]);}};
  const url=client.mediaStreamUrl('video',item.relPath);
  for(const local of ['blob:example','/media/local?v=1']){
    setVideoSource(video,url);
    setVideoSource(video,local);
    assert.deepEqual(requests.splice(0),[[url,'anonymous'],[local,null]]);
  }
});

test('the sidecar becomes this render’s transcript without overwriting later edits',async()=>{
  const [render]=await discoverRenders(client,'a b'),saved={videos:[],comments:[],transcripts:{}};
  const info={durationMs:2000,fps:25};
  saveRender(saved,render,info,await readRenderTranscript(client,render));
  assert.equal(saved.transcripts[render.id].words[0].text,'Hello');
  saveRender(saved,render,info,{words:[{...words[0],text:'Changed'}]});
  assert.equal(saved.videos.length,1);
  assert.equal(saved.transcripts[render.id].words[0].text,'Hello');
});

test('offline helper, missing selection and unreadable transcripts fall back silently',async()=>{
  const offline=createHelperClient({fetchImpl:async()=>{throw Error('offline');}});
  assert.deepEqual(await discoverRenders(offline,'video'),[]);
  assert.deepEqual(await discoverRenders(client,''),[]);
  assert.equal(await readRenderTranscript(offline,{videoId:'video',item}),null);
  const saved={videos:[]};
  saveRender(saved,{id:'test',title:item.name,label:'Studio Helper',item},{durationMs:2000},{words:[]});
  assert.equal(saved.videos.length,1);
});
