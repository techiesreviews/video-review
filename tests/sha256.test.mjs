import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomBytes} from 'node:crypto';
import {fileSha256} from '../web/sha256.js';

test('a file read in stretches has the hash of its whole contents',async()=>{
  for(const size of [0,1,55,56,63,64,65,127,128,1000,4096,100_003]){
    const bytes=randomBytes(size),expected=createHash('sha256').update(bytes).digest('hex');
    for(const stretch of [64,4096,undefined])assert.equal(await fileSha256(new Blob([bytes]),stretch),expected,`${size} bytes, ${stretch} at a time`);
  }
});
