import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const source=readFileSync(new URL('../web/backend.js',import.meta.url),'utf8');
test('the owner shares a pending connection and matches each answer',async()=>{
  const sent=[],timers=new Set();
  const relay=runInNewContext(source.slice(source.indexOf('const relay={'),source.indexOf("  return {\n    mode:'browser'"))+';relay',{
    crypto,location:{},WebSocket:class {readyState=1;send(text){sent.push(JSON.parse(text));}},
    setTimeout(fn){timers.add(fn);return fn;},clearTimeout(fn){timers.delete(fn);}
  });
  relay.owner=true;relay.open();
  const answer=(i,token)=>relay.ws.onmessage({data:JSON.stringify({type:'token',id:sent[i].id,token})});
  const first=relay.connect(),second=relay.connect();
  assert.equal(sent.length,1);
  await answer(0,'first');
  assert.deepEqual(await Promise.all([first,second]),['first','first']);
  assert.equal(timers.size,0);
  const late=relay.connect();
  for(const fn of [...timers])fn();
  await assert.rejects(late,/try again/i);
  const retry=relay.connect();
  await answer(1,'late');await answer(2,'second');
  assert.equal(await retry,'second');
});
