import test from 'node:test';
import assert from 'node:assert/strict';
import {giveBack,newer,sending,typed} from '../web/drafts.js';

/** A box after these values were typed in it while its first words were on their way. */
function box(first,...values){const sent=sending(first);for(const value of values)typed(sent,value);return [sent,values.at(-1)??first];}

test('only the words that were sent leave the box',()=>{
  assert.equal(newer(...box('First')),'');
  assert.equal(newer(...box('First','First ','First then more')),'then more');
  assert.equal(newer(...box('First','','First')),'First','the same words typed again are new');
  assert.equal(newer(...box('First','Fir','First, but better')),'First, but better','rewritten words are all kept');
});
test('after a failed save the box holds what was sent and what was typed since',()=>{
  assert.equal(giveBack(...box('First')),'First');
  assert.equal(giveBack(...box('First','First then more')),'First then more');
  assert.equal(giveBack(...box('First','','Other')),'First\nOther');
  assert.equal(giveBack(...box('First','')),'First');
});
