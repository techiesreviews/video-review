// Where the author letters on the timeline go when they would cover each other.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spreadMarkers} from '../web/pin-layout.js';

const apart=(places,gaps)=>places.slice(1).every((x,i)=>x-places[i]>=gaps[i]-1e-9);

test('letters that already fit stay exactly where they are',()=>{
  assert.deepEqual(spreadMarkers([0,17,60.5],[17,17],100),[0,17,60.5]);
  assert.deepEqual(spreadMarkers([],[],100),[]);
});
test('two letters on one spot move apart evenly, and stay on the timeline',()=>{
  assert.deepEqual(spreadMarkers([50,50],[17],100),[41.5,58.5]);
  assert.deepEqual(spreadMarkers([0,0],[17],100),[0,17]);
  assert.deepEqual(spreadMarkers([100,100],[17],100),[83,100]);
});
test('a letter that is pushed aside never lands on the next one',()=>{
  const gaps=[17,17,8,17],places=spreadMarkers([50,50,52,60,71],gaps,200);
  assert.ok(apart(places,gaps),places.join());
  const far=spreadMarkers([50,50,52,60,150],gaps,200);
  assert.equal(far.at(-1),150,'A letter further on does not move');
});
test('more letters than fit share the room in order',()=>{
  const places=spreadMarkers(Array(11).fill(20),Array(10).fill(17),100);
  assert.deepEqual([places[0],places.at(-1)],[0,100]);
  assert.ok(apart(places,Array(10).fill(10)),places.join());
});
