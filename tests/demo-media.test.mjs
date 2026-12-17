import test from 'node:test';
import assert from 'node:assert/strict';
import {demoMedia} from '../cloud/demo-media.js';

const bytes=Uint8Array.from({length:256},(_,i)=>i),etag='"demo-file"';
function assets(status=200){return {async fetch(request){assert.equal(request.headers.get('Range'),null);return new Response(request.method==='HEAD'?null:bytes,{status,headers:{'Content-Type':'video/mp4','Content-Length':'256',ETag:etag}});}};}
const request=(range,options={})=>new Request('https://review.example/demo/shapes.mp4',{...options,headers:{...(range?{Range:range}:{}),...options.headers}});

test('a hosted demo byte request returns the exact requested interval',async()=>{
  const response=await demoMedia(request('bytes=100-199'),assets());
  assert.equal(response.status,206);assert.equal(response.headers.get('Content-Range'),'bytes 100-199/256');assert.equal(response.headers.get('Content-Length'),'100');assert.equal(response.headers.get('Accept-Ranges'),'bytes');
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()),bytes.slice(100,200));
});
test('open-ended and suffix byte requests include the end of the video',async()=>{
  for(const range of ['bytes=250-','bytes=-6','bytes=250-999']){const response=await demoMedia(request(range),assets());assert.equal(response.status,206);assert.equal(response.headers.get('Content-Range'),'bytes 250-255/256');assert.deepEqual(new Uint8Array(await response.arrayBuffer()),bytes.slice(250));}
});
test('an unsatisfiable interval returns the file length and no body',async()=>{
  for(const range of ['bytes=256-','bytes=100-50','bytes=-0']){const response=await demoMedia(request(range),assets());assert.equal(response.status,416);assert.equal(response.headers.get('Content-Range'),'bytes */256');assert.equal((await response.arrayBuffer()).byteLength,0);}
});
test('full requests, HEAD and unsupported multi-ranges keep a complete response',async()=>{
  for(const range of [null,'bytes=0-1,4-5','invalid']){const response=await demoMedia(request(range),assets());assert.equal(response.status,200);assert.equal((await response.arrayBuffer()).byteLength,256);assert.equal(response.headers.get('Accept-Ranges'),'bytes');}
  const head=await demoMedia(request('bytes=0-1',{method:'HEAD'}),assets());assert.equal(head.status,200);assert.equal(head.headers.get('Content-Length'),'256');assert.equal((await head.arrayBuffer()).byteLength,0);
});
test('If-Range only returns partial bytes for the same representation',async()=>{
  assert.equal((await demoMedia(request('bytes=0-1',{headers:{'If-Range':etag}}),assets())).status,206);
  assert.equal((await demoMedia(request('bytes=0-1',{headers:{'If-Range':'"another-file"'}}),assets())).status,200);
});
