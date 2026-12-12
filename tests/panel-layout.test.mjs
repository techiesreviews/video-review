import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PANELS,NARROW,WIDE,arrange,drop,hide,isValid,keyTarget,pointerTarget,readLayouts,resize,same,saveLayouts,show,shown,visible,
} from '../web/panel-layout.js';

const W=1440,H=854;
const on=(layout,w=W,h=H)=>arrange(layout,w,h).panels;
const stackOf=(layout,key)=>arrange(layout,W,H).stacks.find(stack=>stack.tabs.includes(key));
const store=(value)=>{const held=new Map(value===undefined?[]:[['techies-review-panels',value]]);return {getItem:key=>held.get(key)??null,setItem:(key,next)=>held.set(key,next)};};

// Every pixel of the dock belongs to exactly one panel: no gap, no overlap.
function assertFlush(layout,w=W,h=H) {
  const {stacks}=arrange(layout,w,h);
  assert.equal(stacks.reduce((sum,box)=>sum+box.w*box.h,0),w*h);
  for(const box of stacks)for(const other of stacks)if(box!==other)assert.ok(box.x+box.w<=other.x||other.x+other.w<=box.x||box.y+box.h<=other.y||other.y+other.h<=box.y);
}

test('both first layouts hold all four panels and fill the dock',()=>{
  for(const [layout,w,h] of [[WIDE,1440,854],[WIDE,1023,701],[NARROW,390,798]]){
    assert.ok(isValid(layout));
    assert.deepEqual([...visible(layout)].sort(),[...PANELS].sort());
    assertFlush(layout,w,h);
  }
});

test('the first wide layout has the comments as a side panel beside video, timeline and text',()=>{
  const panels=on(WIDE);
  assert.equal(panels.comments.x+panels.comments.w,W);
  assert.equal(panels.comments.h,H);
  assert.equal(panels.video.x,0);
  assert.ok(panels.video.y<panels.timeline.y&&panels.timeline.y<panels.text.y);
  assert.ok(panels.video.h>panels.timeline.h);
});

test('on a phone the text and the comments share one place',()=>{
  assert.deepEqual(shown(NARROW),['video','timeline','text']);
  assert.deepEqual(shown(show(NARROW,'comments')),['video','timeline','comments']);
});

test('dropping in the middle makes tabs and shows the dropped panel',()=>{
  const layout=drop(WIDE,'comments',{key:'text',side:'tab'});
  assert.deepEqual(stackOf(layout,'text').tabs,['text','comments']);
  assert.equal(stackOf(layout,'text').active,'comments');
  assert.equal(on(layout).video.w,W);
  assertFlush(layout);
});

test('dropping on each edge puts the panel beside, above or below, half and half',()=>{
  for(const [side,axis,size,first] of [['left','x','w',true],['right','x','w',false],['top','y','h',true],['bottom','y','h',false]]){
    const layout=drop(WIDE,'comments',{key:'text',side}),{comments,text}=on(layout);
    assert.equal(comments[axis]<text[axis],first,side);
    assert.ok(Math.abs(comments[size]-text[size])<=1,side);
    assertFlush(layout);
  }
});

test('dropping on the outer edge gives the panel a whole side',()=>{
  const left=on(drop(WIDE,'timeline',{root:true,side:'left'}));
  assert.deepEqual([left.timeline.x,left.timeline.y,left.timeline.h],[0,0,H]);
  const below=on(drop(WIDE,'comments',{root:true,side:'bottom'}));
  assert.deepEqual([below.comments.x,below.comments.w,below.comments.y+below.comments.h],[0,W,H]);
});

test('a panel can leave its tabs again',()=>{
  const tabs=drop(WIDE,'comments',{key:'text',side:'tab'}),layout=drop(tabs,'comments',{key:'text',side:'right'});
  assert.deepEqual(stackOf(layout,'text').tabs,['text']);
  assert.deepEqual(stackOf(layout,'comments').tabs,['comments']);
});

test('a hidden panel gives its room away and comes back where it was',()=>{
  const without=hide(WIDE,'comments');
  assert.equal(on(without).video.w,W);
  assert.equal(on(without).comments,undefined);
  assertFlush(without);
  assert.deepEqual(on(show(without,'comments')),on(WIDE));
});

test('a panel hidden from its tabs comes back in the same tabs, in front',()=>{
  const tabs=drop(WIDE,'comments',{key:'text',side:'tab'}),without=hide(tabs,'comments');
  assert.deepEqual(stackOf(without,'text').tabs,['text']);
  assert.ok(on(without).text);
  assert.deepEqual(stackOf(show(without,'comments'),'text'),stackOf(tabs,'text'));
});

test('the last visible panel stays',()=>{
  const one=['video','timeline','comments'].reduce(hide,WIDE);
  assert.deepEqual(visible(one),['text']);
  assert.deepEqual(on(one).text,{x:0,y:0,w:W,h:H});
  assert.equal(hide(one,'text'),one);
});

test('a seam moves the line between two panels and leaves the others alone',()=>{
  const {seams,panels:before}=arrange(WIDE,W,H);
  const line=seams.find(seam=>seam.a==='video'&&seam.b==='timeline');
  const after=on(resize(WIDE,line,60));
  assert.equal(after.video.h,before.video.h+60);
  assert.equal(after.timeline.h,before.timeline.h-60);
  assert.deepEqual(after.text,before.text);
  assert.deepEqual(after.comments,before.comments);
});

test('a seam never pushes a panel out of sight',()=>{
  for(const seam of arrange(WIDE,W,H).seams)for(const by of [-5000,5000]){
    const layout=resize(WIDE,seam,by);
    for(const box of Object.values(on(layout)))assert.ok(box.w>=72&&box.h>=72);
    assertFlush(layout);
  }
});

// 120 px wide and 72 px high: what every panel gets as long as the dock has room for it.
function assertRoomy(layout,w=W,h=H) {
  for(const [key,box] of Object.entries(on(layout,w,h)))assert.ok(box.w>=120&&box.h>=72,`${key} is ${box.w} by ${box.h}`);
  assertFlush(layout,w,h);
}

test('a panel at its least height is not split in two, and other drops give it room first',()=>{
  const low=resize(WIDE,arrange(WIDE,W,H).seams.find(({b})=>b==='text'),5000),{text}=on(low);
  assert.equal(text.h,72);
  assert.deepEqual(pointerTarget(low,'comments',text.x+text.w/2,text.y+4,W,400),null,'outside the dock is no target');
  const above=drop(low,'comments',{key:'text',side:'top'});
  assertRoomy(above);
  // A dock with room for three panels above each other, not for four: near the edge it becomes a tab.
  const h=250,tight=on(WIDE,W,h).text;
  assert.deepEqual(pointerTarget(WIDE,'comments',tight.x+tight.w/2,tight.y+6,W,h),{key:'text',side:'tab'});
  assert.equal(pointerTarget(WIDE,'comments',500,5,W,h),null,'nor is the whole side when it does not fit');
  const tabs=drop(WIDE,'comments',{key:'text',side:'tab'});
  assert.equal(keyTarget(tabs,'comments','top',W,h),null,'the arrow keys do not squeeze it in either');
  assert.deepEqual(keyTarget(tabs,'comments','left',W,h),{key:'text',side:'left'});
});

test('making a panel smaller never takes the parts inside it below their least size',()=>{
  // Timeline and video beside each other with unequal shares, inside the left part; then the comments take all they can.
  let layout=drop(WIDE,'timeline',{key:'video',side:'left'});
  layout=resize(layout,arrange(layout,W,H).seams.find(({a,b})=>a==='timeline'&&b==='video'),-5000);
  assert.equal(on(layout).timeline.w,120);
  const outer=arrange(layout,W,H).seams.find(({b})=>b==='comments');
  for(const by of [-300,-800,-5000])assertRoomy(resize(layout,outer,by));
  // A smaller window does the same, and every kind of drop in it.
  assertRoomy(layout,700,500);
  for(const key of PANELS)for(const other of PANELS)if(key!==other)for(const side of ['left','right','top','bottom'])assertRoomy(drop(layout,key,{key:other,side}),700,500);
});

test('a line next to a panel that is held at its least size starts where it is drawn',()=>{
  const layout={root:{dir:'row',sizes:[.02,.49,.49],children:['text','video','timeline'].map(key=>({tabs:[key],active:key}))},hidden:[]};
  const before=on(layout);assert.equal(before.text.w,120);
  const [first,second]=arrange(layout,W,H).seams;
  assert.deepEqual(on(resize(layout,first,0)),before);
  assert.equal(on(resize(layout,first,10)).text.w,130);
  const after=on(resize(layout,second,-50));
  assert.equal(after.text.w,120);assert.equal(after.video.w,before.video.w-50);
});

test('a panel with a question in it is high enough to answer it, and gets its own height back afterwards',()=>{
  const low=resize(WIDE,arrange(WIDE,W,H).seams.find(({a})=>a==='video'),-5000);
  assert.equal(on(low).video.h,72);
  const asking={...low,asking:'video'};
  assert.equal(on(asking).video.h,264);assertRoomy(asking);
  assert.equal(on(show(asking,'video')).video.h,264);
  assert.equal(on({...asking,asking:null}).video.h,72);
  // Already high enough: nothing moves. Behind another tab: the panel in front keeps its own least height.
  assert.deepEqual(on({...WIDE,asking:'video'}),on(WIDE));
  const covered=drop(low,'comments',{key:'video',side:'tab'});
  assert.deepEqual(on({...covered,asking:'video'}),on(covered));
});

test('moving another line leaves a panel that is held at its least size its own share',()=>{
  const lineOf=(layout,a,h=H)=>arrange(layout,W,h).seams.find(seam=>seam.a===a);
  const low=resize(WIDE,lineOf(WIDE,'video'),-5000),asking={...low,asking:'video'};
  // The question lends Video its height: the other line moves, and Video is as low as before once it is answered.
  const moved=resize(low,lineOf(asking,'timeline'),-40);
  assert.equal(on({...moved,asking:'video'}).video.h,264);
  assert.equal(on({...moved,asking:'video'}).timeline.h,on(asking).timeline.h-40);
  assert.equal(on(moved).video.h,72);
  // Video beside another panel, in a row above the rest: the row gets its own height back too.
  const beside=drop(low,'comments',{key:'video',side:'right'}),own=on(beside).video.h;
  assert.ok(own<264);
  assert.equal(on(resize(beside,lineOf({...beside,asking:'video'},'timeline'),-40)).video.h,own);
  // Pressing Video's own line, or pulling it where it cannot go, saves nothing; making Video higher does.
  for(const delta of [0,-50])assert.deepEqual(resize(low,lineOf(asking,'video'),delta),low);
  assert.equal(on(resize(low,lineOf(asking,'video'),30)).video.h,294);
  // Four above each other: a panel that is squeezed while the question is open gets its height back as well.
  const four={root:{dir:'col',sizes:[72,80,200,502],children:PANELS.map(key=>({tabs:[key],active:key}))},hidden:[]},squeezed={...four,asking:'video'};
  assert.equal(on(squeezed,W,500).timeline.h,72);
  const after=resize(four,lineOf(squeezed,'text',500),20);
  assert.equal(on({...after,asking:'video'},W,500).timeline.h,72);
  assert.deepEqual([on(after).video.h,on(after).timeline.h],[72,80]);
});

test('the question gives up height in a low dock before the other panels lose their least height',()=>{
  // A phone on its side, 568 by 320, has a dock of 275 px.
  assert.deepEqual(Object.values(on({...NARROW,asking:'video'},568,275)).map(box=>box.h),[131,72,72]);
  assertRoomy({...NARROW,asking:'video'},568,275);
  for(let h=216;h<700;h++){
    assertRoomy({...NARROW,asking:'video'},390,h);
    const {video}=on({...NARROW,asking:'video'},390,h);assert.ok(video.h>=Math.min(264,h-144),`${h}: ${video.h}`);
  }
  // Beside the others it can have the whole height of the dock.
  const beside=drop(NARROW,'video',{root:true,side:'left'});
  assert.equal(on({...beside,asking:'video'},568,200).video.h,200);
});

test('moving another line while the question is open keeps the height of every panel that is not at that line',()=>{
  const layout={root:{dir:'col',sizes:[7,1,7],children:[['video'],['timeline'],['text','comments']].map(tabs=>({tabs,active:tabs[0]}))},hidden:[]};
  const h=522,high=shape=>Object.fromEntries(Object.entries(on(shape,390,h)).map(([key,box])=>[key,box.h])),asking=shape=>({...shape,asking:'video'});
  assert.deepEqual(high(layout),{video:225,timeline:72,text:225});assert.deepEqual(high(asking(layout)),{video:264,timeline:72,text:186});
  let moved=layout;
  for(const by of [20,30,-25]){
    const before=high(asking(moved));
    moved=resize(moved,arrange(asking(moved),390,h).seams[1],by);
    assert.equal(high(moved).video,225);assert.deepEqual(high(asking(moved)),{video:264,timeline:before.timeline+by,text:before.text-by});
  }
});

test('a panel with more names is wide enough for a finger on each, beside the place of a line',()=>{
  const one=(...tabs)=>({tabs,active:tabs[0]}),split=(dir,...children)=>({dir,sizes:children.map((_,i)=>i?.0001:1),children});
  assert.equal(on({root:split('row',one('video','comments'),split('col',one('timeline'),one('text'))),hidden:[]}).timeline.w,120);
  assert.equal(on({root:split('row',one('video'),split('col',one('timeline'),one('text','comments'))),hidden:[]}).timeline.w,140);
  // Hidden names take no room.
  const tabs=drop(WIDE,'comments',{key:'text',side:'tab'}),side=drop(tabs,'video',{root:true,side:'left'});
  const line=layout=>arrange(layout,W,H).seams.find(({dir})=>dir==='row');
  assert.equal(on(resize(side,line(side),5000)).comments.w,140);
  const fewer=hide(side,'comments');assert.equal(on(resize(fewer,line(fewer),5000)).text.w,120);
});

test('a dock too small for every least size is still filled',()=>{
  assertFlush(WIDE,200,150);for(const box of Object.values(on(WIDE,200,150)))assert.ok(box.w>0&&box.h>0);
});

test('a seam still works next to a hidden panel',()=>{
  const layout=hide(WIDE,'timeline'),seam=arrange(layout,W,H).seams.find(line=>line.a==='video'&&line.b==='text'),before=on(layout);
  assert.equal(on(resize(layout,seam,-40)).video.h,before.video.h-40);
});

test('the pointer finds tabs in the middle, a side near an edge, the whole side at the outer edge',()=>{
  const {text}=on(WIDE),at=(x,y,key='comments')=>pointerTarget(WIDE,key,x,y,W,H);
  assert.deepEqual(at(text.x+text.w/2,text.y+text.h/2),{key:'text',side:'tab'});
  assert.deepEqual(at(text.x+text.w*.9,text.y+text.h/2),{key:'text',side:'right'});
  assert.deepEqual(at(text.x+text.w/2,text.y+text.h*.1),{key:'text',side:'top'});
  assert.deepEqual(at(5,400),{root:true,side:'left'});
  assert.equal(at(-5,400),null);
});

test('a place that changes nothing is not a target',()=>{
  const {comments,video}=on(WIDE);
  assert.equal(pointerTarget(WIDE,'comments',comments.x+comments.w/2,H/2,W,H),null);
  assert.equal(pointerTarget(WIDE,'comments',W-4,H/2,W,H),null);
  assert.equal(pointerTarget(WIDE,'timeline',video.x+video.w/2,video.y+video.h*.9,W,H),null);
  const one=['video','timeline','comments'].reduce(hide,WIDE);
  assert.equal(pointerTarget(one,'text',4,H/2,W,H),null);
});

test('the arrow keys can take a panel into a neighbour, out on the far side and to the outer edge',()=>{
  assert.deepEqual(keyTarget(WIDE,'timeline','top',W,H),{key:'video',side:'tab'});
  const tabs=drop(WIDE,'timeline',{key:'video',side:'tab'});
  assert.deepEqual(keyTarget(tabs,'timeline','top',W,H),{key:'video',side:'top'});
  assert.deepEqual(keyTarget(WIDE,'timeline','left',W,H),{root:true,side:'left'});
  assert.equal(keyTarget(WIDE,'comments','right',W,H),null);
});

test('a saved layout comes back, and a broken one becomes the first layout',()=>{
  const storage=store(),wide=hide(drop(WIDE,'text',{root:true,side:'left'}),'video');
  saveLayouts(storage,{wide,narrow:NARROW});
  assert.deepEqual(on(readLayouts(storage).wide),on(wide));
  const bad=['nonsense','null','[]','{"wide":{}}',JSON.stringify({wide:{root:{tabs:['video','video'],active:'video'},hidden:[]}}),JSON.stringify({wide:{...WIDE,hidden:PANELS}}),JSON.stringify({wide:{...WIDE,root:{...WIDE.root,sizes:[1,-1]}}})];
  for(const value of bad)assert.deepEqual(readLayouts(store(value)),{wide:WIDE,narrow:NARROW},value);
  assert.deepEqual(readLayouts({getItem(){throw new Error('blocked');}}),{wide:WIDE,narrow:NARROW});
  assert.doesNotThrow(()=>saveLayouts({setItem(){throw new Error('full');}},{wide,narrow:NARROW}));
});

test('a layout is the first one again after everything is put back',()=>{
  assert.ok(same(show(hide(WIDE,'comments'),'comments'),WIDE));
  assert.ok(!same(hide(WIDE,'comments'),WIDE));
  assert.ok(!same(resize(WIDE,arrange(WIDE,W,H).seams[0],80),WIDE));
  assert.ok(!same(drop(WIDE,'comments',{root:true,side:'left'}),WIDE));
});
