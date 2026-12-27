// A hosted review in a fresh browser, with all requests and the relay kept local.
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const browser=await chromium.launch();
try{
  const page=await browser.newPage();
  await page.route('**/*',route=>{
    const path=new URL(route.request().url()).pathname;
    if(path==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html>'});
    if(path.endsWith('.js')||path.endsWith('.json'))return route.fulfill({path:resolve('web',path.slice(1))});
    return route.fulfill({status:404});
  });
  await page.goto('http://localhost/');
  const result=await page.evaluate(async()=>{
    const wait=ms=>new Promise(done=>setTimeout(done,ms));
    window.WebSocket=class{
      readyState=1;
      sent=[];
      constructor(){window.socket=this;setTimeout(()=>this.onopen());}
      send(text){const msg=JSON.parse(text);if(msg.type!=='hello')this.sent.push(msg);}
      receive(msg){this.onmessage({data:JSON.stringify(msg)});}
    };
    const {openBackend}=await import('/backend.js');
    const app=await openBackend({});
    const video={id:'v',title:'V',label:'V',durationMs:8000,fps:30};
    app.videos().push(video);
    await new Promise(done=>{
      const open=indexedDB.open('video-review');
      open.onsuccess=()=>{
        const tx=open.result.transaction('kv','readwrite');
        tx.objectStore('kv').put({videos:[video],comments:[]},'state');
        tx.oncomplete=()=>{open.result.close();done();};
      };
    });
    await app.load();
    while(!window.socket)await wait(10);
    const status={type:'status',connected:true,playheadUpdates:true};
    const seek=playheadMs=>app.setView({videoId:'v',playheadMs});
    seek(0);
    socket.receive(status);
    seek(123);await wait(230);
    const first=socket.sent.slice();
    socket.receive({type:'need-context',snapshot:first[0].snapshot});
    const resent=socket.sent.at(-1);
    video.fileName='changed.wav';
    seek(234);await wait(230);
    const file=socket.sent.at(-1);
    await app.apply({action:'add',videoId:'v',startMs:234,text:'Keep this'});
    seek(300);await wait(230);
    const edit=socket.sent.at(-1);
    socket.receive({type:'status',connected:true});
    seek(345);await wait(230);
    const legacy=socket.sent.at(-1);
    socket.receive(status);
    seek(456);
    const old=socket;
    old.readyState=3;old.onclose();
    window.dispatchEvent(new Event('online'));
    await wait(230);
    old.receive(status);
    const early=socket.sent.length;
    socket.receive(status);
    const reconnect=socket.sent.at(-1);
    seek(567);socket.receive({...status,connected:false});
    await wait(230);
    return {first,resent,file,edit,legacy,early,reconnect,afterDisconnect:socket.sent.length};
  });
  assert.equal(result.first[0].type,'context');
  assert.deepEqual(result.first[1],{type:'playhead',snapshot:result.first[0].snapshot,playheadMs:123});
  assert.equal(result.resent.state.view.playheadMs,123);
  assert.notEqual(result.resent.snapshot,result.first[0].snapshot);
  assert.equal(result.file.state.videos[0].fileName,'changed.wav');
  assert.equal(result.edit.state.comments[0].text,'Keep this');
  assert.equal(result.edit.state.view.playheadMs,300);
  assert.equal(result.legacy.state.view.playheadMs,345);
  assert.equal(result.early,0);
  assert.equal(result.reconnect.state.view.playheadMs,456);
  assert.equal(result.afterDisconnect,1);
}finally{await browser.close();}
