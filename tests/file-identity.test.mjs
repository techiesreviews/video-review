import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createFileIdentityCache} from '../web/file-identity.js';

test('verified hashes require a fresh current read and are reused only for the same handle snapshot',async()=>{
 let file=new File(['first'],'cut.mp4',{lastModified:1}),reads=0,hashes=0;
 const handle={async getFile(){reads++;return file;},async isSameEntry(other){return other===handle;}};
 const cache=createFileIdentityCache({hash:async file=>{hashes++;return file.text();}});
 assert.equal((await cache.read('v',handle)).fingerprint,'first');const firstReads=reads;
 assert.equal((await cache.read('v',handle)).fingerprint,'first');assert.ok(reads>firstReads);assert.equal(hashes,1);
 file=new File(['other'],'cut.mp4',{lastModified:2});assert.equal((await cache.read('v',handle)).fingerprint,'other');assert.equal(hashes,2);
 const other={getFile:handle.getFile,async isSameEntry(){return false;}};await cache.read('v',other);assert.equal(hashes,3);
});
test('a failed current read never returns a cached hash',async()=>{
 let denied=false;const handle={async getFile(){if(denied)throw Error('Permission lost');return new File(['same'],'cut.mp4',{lastModified:1});},async isSameEntry(){return true;}};
 const cache=createFileIdentityCache();await cache.read('v',handle);denied=true;await assert.rejects(cache.read('v',handle),/Permission lost/);
});
test('a file changed during hashing is refused and does not populate the cache',async()=>{
 let file=new File(['before'],'cut.mp4',{lastModified:1}),change=true,hashes=0;
 const handle={async getFile(){return file;},async isSameEntry(){return true;}};
 const cache=createFileIdentityCache({hash:async current=>{hashes++;if(change)file=new File(['after'],'cut.mp4',{lastModified:2});return current.text();}});
 await assert.rejects(cache.read('v',handle),/file changed/);change=false;assert.equal((await cache.read('v',handle)).fingerprint,'after');assert.equal(hashes,2);
});

test('a persisted verification survives a new cache instance but still rereads current handle metadata',async()=>{
 let record,reads=0,hashes=0;const file=new File(['same'],'cut.mp4',{lastModified:1});
 const handle={async getFile(){reads++;return file;},async isSameEntry(other){return other===handle;}};
 const options={hash:async file=>{hashes++;return file.text();},load:async()=>record,save:async(id,next)=>{record=next;}};
 await createFileIdentityCache(options).read('v',handle);const before=reads;
 assert.equal((await createFileIdentityCache(options).read('v',handle)).fingerprint,'same');assert.ok(reads>before);assert.equal(hashes,1);
});
