// Where the author letters on the timeline go when they would cover each other.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spreadMarkers,groupedMarkerLayout as groupedMarkerLayoutForTest} from '../web/pin-layout.js';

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

test('dense comments near the start stay grouped near their real time instead of spanning the recording',async()=>{
  const {crowdedMarkerGroups}=await import('../web/pin-layout.js');
  const wanted=Array.from({length:22},(_,i)=>Math.max(0,i*1000/7200000*366-8));
  const groups=crowdedMarkerGroups(wanted,Array(21).fill(17),349);
  assert.deepEqual(groups,[Array.from({length:22},(_,i)=>i)]);
  assert.deepEqual(crowdedMarkerGroups([0,0,180,180,349,349],[17,17,17,17,17],349),[]);
});

test('a dense group counts as one marker and never shifts a distant comment',async()=>{
  const {groupedMarkerLayout}=await import('../web/pin-layout.js');
  const wanted=[...Array.from({length:12},(_,i)=>Math.max(0,i/7200*366-8)),114];
  const {groups,places}=groupedMarkerLayout(wanted,Array(12).fill(17),349);
  assert.equal(groups.length,1);assert.equal(groups[0].length,12);
  assert.equal(places.at(-1),114);
  const spread=Array.from({length:30},(_,i)=>i*76*60/29/7200*366);
  const packed=groupedMarkerLayout(spread,Array(29).fill(17),349);
  assert.ok(packed.places.every((at,i)=>Math.abs(at-spread[i])<=102),'Every comment remains within the layout displacement limit');
  assert.ok(packed.groups.every(group=>spread[group.at(-1)]-spread[group[0]]<=34));
});

test('a dense crowd does not group a distant pair that already fits',()=>{
  const wanted=[...Array(8).fill(0),300,300];
  const {groups,places}=groupedMarkerLayoutForTest(wanted,Array(9).fill(17),349);
  assert.deepEqual(groups,[Array.from({length:8},(_,i)=>i)]);
  assert.ok(Math.abs(places[8]-300)<17&&Math.abs(places[9]-300)<17);
});

test('reducing the largest pushed crowd first keeps a nearer pair separate too',()=>{
  for(const wanted of [[...Array(12).fill(0),60,60],[10,10,10,10,10,10,10,25,40,46,300,300]]){
    const {groups,places}=groupedMarkerLayoutForTest(wanted,Array(wanted.length-1).fill(17),349);
    assert.equal(groups.length,1);assert.ok(groups[0].length>2);
    assert.ok(!groups.some(group=>group.includes(wanted.length-1)));
    assert.notEqual(places.at(-1),places.at(-2));
    assert.ok(Math.abs(places.at(-1)-wanted.at(-1))<17&&Math.abs(places.at(-2)-wanted.at(-2))<17);
  }
});

test('uniformly crowded markers group when their individual targets cannot fit',()=>{
  const wanted=Array.from({length:200},(_,i)=>i*349/199),{groups,places}=groupedMarkerLayoutForTest(wanted,Array(199).fill(17),349);
  assert.ok(groups.length>0,'overfull targets need a chooser even when none moves far');
  const hidden=new Set(groups.flatMap(group=>group.slice(1))),visible=places.filter((_,i)=>!hidden.has(i));
  assert.ok(apart(visible,Array(visible.length-1).fill(17)),'every remaining target has its full clickable room');
  assert.equal(new Set([...groups.flat(),...wanted.map((_,i)=>i).filter(i=>!groups.some(group=>group.includes(i)))]).size,200);
});
