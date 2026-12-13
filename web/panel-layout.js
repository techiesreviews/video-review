// Where the panels sit: a tree of rows and columns with a stack of tabs at each end (docs/adr/0008). Everything here is
// plain data in, plain data out; web/panels.js draws it. A hidden panel stays in the tree, so it comes back where it was.
//   layout  {root, hidden:[key], asking?:key}   asking: the panel with a question in it, for as long as it is open
//   split   {dir:'row'|'col', sizes:[share], children:[split|stack]}
//   stack   {tabs:[key], active:key}
export const PANELS=['video','timeline','text','comments'];

const MIN={row:120,col:72}; // px: the smallest a panel gets, as long as the dock has room for it
const PLAYABLE=88;          // px: the same for Video's height: its name bar and a Play button, 44 each under a finger
const ASKING=264;           // px: the height a panel with a question in it gets, so the words and the button fit
const READABLE={width:250,height:120,narrow:360,tall:200,twoChoicesNarrow:501,wrappedChoices:300}; // px: a question can still be read and answered from this size, with the words on its button whole; a narrow one, with that button below the text, from `tall`
const NAME=44,LINE=52;      // px: the width of one name under a finger, and the rest of a name bar with the place of a line in it
const OUTER=16;             // px from the dock's own edge: the panel takes that whole side
const NEAR=.28;             // share of a panel from its edge: beside it; further in: as a tab
const OUTER_SHARE=.3;

const stack=(...tabs)=>({tabs,active:tabs[0]});
/** The first layout: the comments as a side panel, the rest above each other. */
export const WIDE={root:{dir:'row',sizes:[.74,.26],children:[
  {dir:'col',sizes:[.42,.29,.29],children:[stack('video'),stack('timeline'),stack('text')]},
  stack('comments'),
]},hidden:[]};
/** The first layout on a phone: everything above each other, text and comments as tabs. */
export const NARROW={root:{dir:'col',sizes:[.29,.33,.38],children:[stack('video'),stack('timeline'),stack('text','comments')]},hidden:[]};

const sum=list=>list.reduce((total,value)=>total+value,0);
const clamp=(value,low,high)=>Math.min(high,Math.max(low,value));
const stacksOf=node=>node.tabs?[node]:node.children.flatMap(stacksOf);
const dirOf=side=>side==='left'||side==='right'?'row':'col';
const isBefore=side=>side==='left'||side==='top';

/** The same tree without empty stacks, splits of one, or a row directly inside a row. Null when nothing is left. */
function tidy(node) {
  if(node.tabs)return node.tabs.length?{tabs:node.tabs,active:node.tabs.includes(node.active)?node.active:node.tabs[0]}:null;
  const children=[],sizes=[],total=sum(node.sizes);
  node.children.forEach((child,i)=>{
    const kept=tidy(child),share=node.sizes[i]/total;
    if(!kept)return;
    if(kept.dir===node.dir){children.push(...kept.children);sizes.push(...kept.sizes.map(size=>share*size/sum(kept.sizes)));}
    else{children.push(kept);sizes.push(share);}
  });
  return children.length>1?{dir:node.dir,sizes,children}:children[0]??null;
}
const without=(node,drop)=>node.tabs?{...node,tabs:node.tabs.filter(key=>!drop.includes(key))}:{...node,children:node.children.map(child=>without(child,drop))};
/** The tree with the stack that holds `key` replaced by what `change` makes of it. */
const replaceStack=(node,key,change)=>node.tabs?(node.tabs.includes(key)?change(node):node):{...node,children:node.children.map(child=>replaceStack(child,key,change))};
const split=(node,added,side,share)=>isBefore(side)
  ?{dir:dirOf(side),sizes:[share,1-share],children:[added,node]}
  :{dir:dirOf(side),sizes:[1-share,share],children:[node,added]};

/** The panels that are not hidden, also the ones behind another tab. */
export const visible=layout=>stacksOf(layout.root).flatMap(({tabs})=>tabs).filter(key=>!layout.hidden.includes(key));
/** The panels on screen: the front tab of every stack. */
export const shown=layout=>stacksOf(layout.root).map(node=>front(node,layout.hidden)).filter(Boolean);
const front=({tabs,active},hidden)=>hidden.includes(active)?tabs.find(key=>!hidden.includes(key)):active;

/** Bring a panel on screen: no longer hidden, and in front of the other tabs. */
export const show=(layout,key)=>({...layout,root:replaceStack(layout.root,key,node=>({...node,active:key})),hidden:layout.hidden.filter(other=>other!==key)});
/** Hide a panel. The last one stays: an empty dock has nothing to drag or close. */
export function hide(layout,key) {
  const left=visible(layout);
  return left.includes(key)&&left.length>1?{...layout,hidden:[...layout.hidden,key]}:layout;
}

/** Put a panel somewhere else. The target comes from pointerTarget or keyTarget. */
export function drop(layout,key,target) {
  const rest=tidy(without(layout.root,[key])),added=stack(key);
  const root=target.root?split(rest,added,target.side,OUTER_SHARE)
    :replaceStack(rest,target.key,node=>target.side==='tab'?{tabs:[...node.tabs,key],active:key}:split(node,added,target.side,.5));
  return {...layout,root:tidy(root)};
}

/** The least room a part of the layout needs along `dir`; a panel with a question in it needs `asking` px of height. */
function least(node,dir,layout,asking=ASKING) {
  if(node.tabs){
    const key=front(node,layout.hidden);
    if(!key)return 0;
    if(dir==='row')return Math.max(MIN.row,LINE+NAME*node.tabs.filter(tab=>!layout.hidden.includes(tab)).length);
    return Math.max(key==='video'?PLAYABLE:MIN.col,key===layout.asking?asking:0);
  }
  const parts=node.children.map(child=>least(child,dir,layout,asking));
  return node.dir===dir?sum(parts):Math.max(...parts);
}

/** Whether every panel gets its least size in a dock of w by h pixels, and a question in one can still be answered. */
const fits=(layout,w,h)=>least(layout.root,'row',layout)<=w&&least(layout.root,'col',layout,0)<=h&&!crowded(layout,w,h);

/** `room` pixels divided by share, each part at least its own least; without room for that, divided by those leasts. */
function divide(room,shares,leasts) {
  if(sum(leasts)>room)return leasts.map(size=>room*size/sum(leasts));
  const held=shares.map(()=>false);
  for(;;){
    const free=room-sum(leasts.filter((_,i)=>held[i])),total=sum(shares.filter((_,i)=>!held[i]));
    const sizes=shares.map((share,i)=>held[i]?leasts[i]:free*share/total),short=sizes.map((size,i)=>!held[i]&&size<leasts[i]);
    if(!short.includes(true))return sizes;
    short.forEach((is,i)=>{held[i]||=is;});
  }
}

/** Every panel's, stack's and seam's place in a dock of w by h pixels, on whole pixels and without gaps. */
export function arrange(layout,w,h) {
  const {root,hidden}=layout,panels={},stacks=[],seams=[];
  // In a low dock the question gives up height first, so the other panels keep their least; its words scroll.
  const asking=ASKING-Math.max(0,least(root,'col',layout)-h);
  const place=(node,box,path)=>{
    if(node.tabs){
      const active=front(node,hidden);
      panels[active]=box;stacks.push({...box,active,tabs:node.tabs.filter(key=>!hidden.includes(key))});
      return [active];
    }
    const row=node.dir==='row',start=row?box.x:box.y,room=row?box.w:box.h;
    const drawn=node.children.map((child,i)=>({child,i})).filter(({child})=>stacksOf(child).some(part=>front(part,hidden)));
    const leasts=drawn.map(({child})=>least(child,node.dir,layout,asking));
    let end=0,last=0;
    const parts=divide(room,drawn.map(({i})=>node.sizes[i]),leasts).map((size,at)=>{
      end+=size;
      const to=Math.round(end),px=to-last;last=to;
      return {i:drawn[at].i,size:px,held:size<=leasts[at],least:leasts[at]};
    });
    let from=start,before=null;
    const keys=[];
    for(const [at,{child,i}] of drawn.entries()){
      const {size}=parts[at],to=from+size;
      const part=row?{...box,x:from,w:size}:{...box,y:from,h:size},inside=place(child,part,[...path,i]);
      if(before)seams.push({path,parts,i:before.i,j:i,dir:node.dir,a:before.keys.at(-1),b:inside[0],before:before.size,after:size,
        leastBefore:parts[at-1].least,leastAfter:parts[at].least,
        ...(row?{x:from,y:box.y,w:0,h:box.h}:{x:box.x,y:from,w:box.w,h:0})});
      before={i,size,keys:inside};from=to;keys.push(...inside);
    }
    return keys;
  };
  place(root,{x:0,y:0,w,h},[]);
  // Outer seams first: where two cross, the inner one is drawn on top, for the outer one is longer and has room elsewhere.
  return {panels,stacks,seams:seams.sort((a,b)=>a.path.length-b.path.length)};
}

/** Whether the panel with a question in it is on screen among others, and too small there to read and answer it. */
export function crowded(layout,w,h,{choices=1}={}) {
  // Two choices stack below the question through 500px, matching the gate container rule in style.css.
  const narrow=choices>1?READABLE.twoChoicesNarrow:READABLE.narrow;
  const box=visible(layout).length>1&&arrange(layout,w,h).panels[layout.asking];
  const height=choices>1&&box?.w<READABLE.wrappedChoices?ASKING:box?.w<narrow?READABLE.tall:READABLE.height;
  return !!box&&(box.w<READABLE.width||box.h<height);
}

/** How far a seam goes when it is pulled by `delta` pixels: until one side has its least size. */
const travel=({before,after,leastBefore,leastAfter},delta)=>clamp(delta,Math.min(0,leastBefore-before),Math.max(0,after-leastAfter));

/** Move a seam by `delta` pixels: the two sides trade room, the rest of the layout stays. The seam is one of `layout`. */
export function resize(layout,seam,delta) {
  const room=seam.before+seam.after,size=seam.before+travel(seam,delta);
  if(size===seam.before)return layout;
  const change=(node,path)=>{
    if(path.length)return {...node,children:node.children.map((child,i)=>i===path[0]?change(child,path.slice(1)):child)};
    // From the sizes in pixels: a panel held at its least size is drawn larger than its share. One that is not at this
    // seam keeps that share, so it gets its own size back with more room.
    const keeps=({i,held})=>held&&i!==seam.i&&i!==seam.j,free=seam.parts.filter(part=>!keeps(part));
    const sizes=[...node.sizes],scale=sum(free.map(({i})=>node.sizes[i]))/sum(free.map(part=>part.size));
    for(const part of seam.parts)sizes[part.i]=keeps(part)?Math.min(sizes[part.i],scale*part.size):scale*part.size;
    sizes[seam.i]=scale*size;sizes[seam.j]=scale*(room-size);
    return {...node,sizes};
  };
  return {...layout,root:change(layout.root,seam.path)};
}

/** The same move in `layout`, the one that comes back once the question is answered. `seam` is the line on screen: here it
    goes no further than there, and a line that is only there for the question changes nothing. */
export function resizeBehind(layout,seam,delta,w,h) {
  const own=arrange(layout,w,h).seams.find(({path,i,j})=>i===seam.i&&j===seam.j&&path.join()===seam.path.join());
  return own?resize(layout,own,travel(seam,delta)):layout;
}

/** What a layout looks like without its sizes, to see whether a move changes anything. */
const shape=({root,hidden})=>{
  const name=node=>node.tabs?node.tabs.join('+'):`${node.dir}(${node.children.map(name).join()})`;
  return name(tidy(without(root,hidden)));
};
/** The target, or null when the panel is there already or the dock has no room for it there. */
const useful=(layout,key,target,w,h)=>{const next=drop(layout,key,target);return shape(next)===shape(layout)||!fits(next,w,h)?null:target;};

/** Where a panel lands when it is let go at x,y: {key,side}, {root:true,side}, or null for "back where it was". */
export function pointerTarget(layout,key,x,y,w,h) {
  if(x<0||y<0||x>w||y>h)return null;
  const nearest=(box)=>Object.entries({left:x-box.x,right:box.x+box.w-x,top:y-box.y,bottom:box.y+box.h-y});
  const closest=list=>list.reduce((best,item)=>item[1]<best[1]?item:best);
  const [outer,distance]=closest(nearest({x:0,y:0,w,h}));
  if(distance<OUTER)return visible(layout).length>1?useful(layout,key,{root:true,side:outer},w,h):null;
  const under=arrange(layout,w,h).stacks.find(box=>x>=box.x&&x<=box.x+box.w&&y>=box.y&&y<=box.y+box.h);
  const other=under.tabs.find(tab=>tab!==key);
  if(!other)return null;
  const [side,near]=closest(nearest(under).map(([name,px])=>[name,px/(dirOf(name)==='row'?under.w:under.h)]));
  const beside={key:other,side};
  if(near<NEAR&&fits(drop(layout,key,beside),w,h))return useful(layout,key,beside,w,h);
  return under.tabs.includes(key)?null:{key:other,side:'tab'};
}

/** Where a panel goes with the keyboard: out of its tabs, else into the neighbour's tabs, else the dock's outer edge. */
export function keyTarget(layout,key,side,w,h) {
  const {stacks}=arrange(layout,w,h),own=stacks.find(({tabs})=>tabs.includes(key));
  const mate=own.tabs.find(tab=>tab!==key);
  if(mate)return useful(layout,key,{key:mate,side},w,h);
  const row=dirOf(side)==='row',away=box=>isBefore(side)
    ?(row?own.x-box.x-box.w:own.y-box.y-box.h)
    :(row?box.x-own.x-own.w:box.y-own.y-own.h);
  const shared=box=>row?Math.min(own.y+own.h,box.y+box.h)-Math.max(own.y,box.y):Math.min(own.x+own.w,box.x+box.w)-Math.max(own.x,box.x);
  const [neighbour]=stacks.filter(box=>box!==own&&away(box)>=0&&shared(box)>0).sort((a,b)=>away(a)-away(b)||shared(b)-shared(a));
  if(neighbour)return {key:neighbour.active,side:'tab'};
  return visible(layout).length>1?useful(layout,key,{root:true,side},w,h):null;
}

/** Whether two layouts are the same arrangement: places, hidden panels, and sizes to the percent. Which tab is in front does not count. */
export function same(a,b) {
  const name=node=>node.tabs?node.tabs.join('+'):`${node.dir}(${node.children.map((child,i)=>`${name(child)}:${Math.round(100*node.sizes[i]/sum(node.sizes))}`).join()})`;
  return name(a.root)===name(b.root)&&[...a.hidden].sort().join()===[...b.hidden].sort().join();
}

/** A layout that can be drawn: every panel exactly once, real sizes, and at least one panel not hidden. */
export function isValid(layout) {
  const keys=[];
  const good=node=>{
    if(Array.isArray(node?.tabs)){keys.push(...node.tabs);return node.tabs.length>0&&node.tabs.includes(node.active);}
    return ['row','col'].includes(node?.dir)&&Array.isArray(node.children)&&node.children.length>1&&Array.isArray(node.sizes)&&node.sizes.length===node.children.length
      &&node.sizes.every(size=>Number.isFinite(size)&&size>0)&&node.children.every(good);
  };
  return good(layout?.root)&&[...keys].sort().join()===[...PANELS].sort().join()
    &&Array.isArray(layout.hidden)&&layout.hidden.every(key=>PANELS.includes(key))&&visible(layout).length>0;
}

export const PANELS_KEY='techies-review-panels';
/** The saved layouts, one for wide windows and one for phones; a missing, broken or blocked one is the first layout. */
export function readLayouts(storage) {
  let saved={};
  try{saved=JSON.parse(storage?.getItem(PANELS_KEY))||{};}catch{} // blocked storage or a broken entry: the first layouts apply
  return {wide:isValid(saved.wide)?saved.wide:WIDE,narrow:isValid(saved.narrow)?saved.narrow:NARROW};
}
export function saveLayouts(storage,layouts) {
  try{storage.setItem(PANELS_KEY,JSON.stringify(layouts));}catch{} // blocked or full storage: the layout works now, it is just not kept
}
