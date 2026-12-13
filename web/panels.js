// The four panels on screen: drawing the layout, dragging a panel by its name, the seams, the Panels menu and Reset.
// The layout itself is plain data in web/panel-layout.js. A panel's element never moves in the page: a <video> that is
// moved stops playing, and the transcript would lose its place. Only its position and size change.
import {NARROW,PANELS,WIDE,arrange,crowded,drop,hide,keyTarget,pointerTarget,readLayouts,resize,resizeBehind,same,saveLayouts,show,shown,visible} from './panel-layout.js';

const NAMES={video:'Video',timeline:'Timeline',text:'Text',comments:'Comments'};
const FIRST={wide:WIDE,narrow:NARROW};
const FOCUS=['video','timeline']; // what theater and full screen show
const SIDE_OF={ArrowLeft:'left',ArrowRight:'right',ArrowUp:'top',ArrowDown:'bottom'};
const DRAG_START=5; // px before a press on a name becomes a drag
const CROSS='<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';

const make=(tag,className,props={})=>Object.assign(document.createElement(tag),{className},props);
const setBox=(element,{x,y,w,h})=>Object.assign(element.style,{left:`${x}px`,top:`${y}px`,width:`${w}px`,height:`${h}px`});

/**
 * `dock` holds one .panel[data-panel] per panel, each with a .panel-body. `menu` and `reset` are the two controls in the
 * top bar, `menuButton` opens the menu. `onChange` runs after every draw, `onMove` on every frame until the panels stand
 * still again; `leaveTheater` turns the theater setting off.
 */
export function createPanels({dock,menu,menuButton,reset,storage,onChange,onMove,leaveTheater}) {
  const narrow=matchMedia('(max-width:820px)'),layouts=readLayouts(storage);
  const panels={},seams=[];
  let drawn=null,theater=false,needed=null,asking=null,stopDrag=null,moving=null;
  let lent=null;   // the layout on screen after a line moved with a question open; the saved one has that move in its own sizes
  let alone=false; // the question has the whole dock, for among the other panels it is too small to answer
  let left=false;  // the user chose another panel over that, and keeps it until the question has room again
  let leaving=false; // full screen takes a moment to close; the panels already show, so one can take the focus
  const mode=()=>narrow.matches?'narrow':'wide';
  const saved=()=>layouts[mode()];
  /** A layout with the needed panel brought up. */
  const raised=own=>needed&&!shown(own).includes(needed)?show(own,needed):own;
  const among=()=>({...raised(lent??saved()),asking});
  /** The layout on screen: the saved one, with the needed panel brought up and room for the question in it. */
  const layout=()=>alone?{...among(),hidden:PANELS.filter(key=>key!==asking)}:among();
  const isLast=key=>visible(saved()).every(other=>other===key);
  const fullScreen=()=>document.fullscreenElement===dock&&!leaving;
  const focused=()=>fullScreen()||theater&&!narrow.matches;
  const onScreen=()=>focused()?FOCUS:shown(layout());
  const listed=()=>focused()?FOCUS:visible(layout());

  for(const key of PANELS){
    const element=dock.querySelector(`[data-panel=${key}]`),body=element.querySelector('.panel-body');
    const tabs=make('div','panel-tabs'),close=make('button','panel-close',{type:'button',innerHTML:CROSS,title:`Hide ${NAMES[key]}`});
    tabs.setAttribute('role','tablist');close.setAttribute('aria-label',`Hide ${NAMES[key]}`);
    body.id||=`${key}PanelBody`;body.setAttribute('role','tabpanel');body.setAttribute('aria-label',NAMES[key]);
    close.onclick=()=>{hidePanel(key);menuButton.focus({preventScroll:true});};
    const bar=make('div','panel-bar');
    bar.append(tabs,close);element.prepend(bar);
    panels[key]={element,body,tabs,close};
  }
  const hint=make('div','drop-place',{hidden:true}),ghost=make('div','panel-ghost',{hidden:true});
  dock.append(hint,ghost);

  /** Save what `edit` makes of the layout, and draw it. */
  function change(edit) {
    leaveFocus();
    const next=edit(saved());
    if(lent&&next!==saved())lent=edit(lent);
    layouts[mode()]=next;saveLayouts(storage,layouts);
    giveRoom();draw();
  }
  function hidePanel(key) {
    if(needed===key)needed=lent=null;
    change(own=>hide(own,key));
  }
  /** Change the layout with `key` in front, also where the needed panel would cover it. */
  function bringUp(key,edit) {
    if(needed&&!shown(show(edit(saved()),needed)).includes(key))needed=lent=null;
    left=key!==asking;
    change(edit);
  }
  const showPanel=key=>bringUp(key,own=>show(own,key));
  /** Whether the question gets the whole dock. */
  function giveRoom() {
    const twoChoices=asking==='video'&&dock.querySelectorAll('.gate-actions > :not([hidden])').length>1;
    const tight=crowded(among(),dock.clientWidth,dock.clientHeight,twoChoices?{narrow:501}:{});
    left&&=tight;alone=tight&&!left;
  }
  /** Move a line by `delta` pixels from where it was in `own`, the saved layout, and in `open`, the one on screen. */
  function moveLine(line,delta,own=saved(),open=among()) {
    layouts[mode()]=resizeBehind(own,line,delta,dock.clientWidth,dock.clientHeight);
    if(asking)lent=resize(open,line,delta);
    draw({still:true});
  }
  /** A line has stopped: save it, and look again whether the question still has room. Not on the way, for then the line
      would go from under the finger. */
  function endLine() {saveLayouts(storage,layouts);giveRoom();draw({still:!alone});}
  function leaveFocus() {
    if(fullScreen()){leaving=true;document.exitFullscreen().catch(()=>{leaving=false;draw();});}
    if(theater&&!narrow.matches)leaveTheater();
  }

  // ---- drawing ----
  function drawTabs(key,list) {
    const {tabs}=panels[key],names=list.join();
    if(tabs.dataset.list===names)return;
    tabs.dataset.list=names;tabs.classList.toggle('several',list.length>1);
    tabs.replaceChildren(...list.map(tab=>{
      const button=make('button','panel-tab',{type:'button',textContent:NAMES[tab],title:'Drag to move, or press Shift and an arrow key',tabIndex:tab===key?0:-1});
      button.dataset.tab=tab;button.setAttribute('role','tab');
      button.setAttribute('aria-selected',tab===key);button.setAttribute('aria-controls',panels[tab].body.id);
      button.setAttribute('aria-keyshortcuts','Shift+ArrowLeft Shift+ArrowRight Shift+ArrowUp Shift+ArrowDown');
      return button;
    }));
  }
  // A hidden panel waits where it will come back; a side panel waits just outside the dock, so it slides away and in.
  function waitingPlace(key,w,h) {
    const box=arrange(show(layout(),key),w,h).panels[key];
    const touches=[box.x===0,box.x+box.w===w,box.y===0,box.y+box.h===h];
    if(touches.filter(Boolean).length!==3)return box;
    const free=touches.indexOf(false);
    return {...box,x:box.x+[box.w,-box.w,0,0][free],y:box.y+[0,0,box.h,-box.h][free]};
  }
  /** The lines that have their place for a finger in this panel's name bar: an upright one where it starts, between two
      name bars; a flat one in the name bar under it with the most room left beside its names. */
  function fingerPlaces({x,y,w}) {
    const lines=dir=>drawn.seams.filter(line=>line.dir===dir&&line.y===y);
    const start=x=>lines('row').some(line=>line.x===x),room=box=>box.w-22*start(box.x)-22*start(box.x+box.w)-44*box.tabs.length;
    const roomiest=line=>drawn.stacks.filter(box=>box.y===y&&box.x>=line.x&&box.x<line.x+line.w).reduce((a,b)=>room(b)>room(a)?b:a);
    return {start:start(x),end:start(x+w),above:lines('col').some(line=>line.x<=x&&x<line.x+line.w&&roomiest(line).x===x)};
  }
  function drawSeams(list) {
    while(seams.length<list.length){const seam=make('div','seam',{tabIndex:0});seam.setAttribute('role','separator');seams.push(seam);}
    seams.forEach((seam,i)=>{
      const line=list[i];
      if(!line)return seam.remove();
      setBox(seam,line);seam.dataset.dir=line.dir;
      seam.setAttribute('aria-orientation',line.dir==='row'?'vertical':'horizontal');
      seam.setAttribute('aria-label',`Resize ${NAMES[line.a]} and ${NAMES[line.b]}`);
      seam.setAttribute('aria-valuenow',Math.round(100*line.before/(line.before+line.after)));
      if(!seam.isConnected)dock.insertBefore(seam,hint);
    });
  }
  function draw({still=false}={}) {
    const w=dock.clientWidth,h=dock.clientHeight,focus=focused(),own=layout(),showing=onScreen(),held=dock.contains(document.activeElement)&&document.activeElement;
    dock.classList.toggle('still',still||focus||dock.classList.contains('focus'));
    dock.classList.toggle('focus',focus);
    dock.classList.toggle('sliding',!still);
    drawn=arrange(own,w,h);
    for(const key of PANELS){
      const {element,body,close}=panels[key],stack=drawn.stacks.find(({tabs})=>tabs.includes(key));
      element.toggleAttribute('data-on',showing.includes(key));
      if(focus&&FOCUS.includes(key)){element.removeAttribute('style');body.removeAttribute('style');continue;}
      const box=stack||waitingPlace(key,w,h);
      setBox(element,box);
      body.style.setProperty('--w',`${box.w}px`);body.style.setProperty('--h',`${box.h}px`);
      drawTabs(key,stack?.tabs||[key]);
      close.hidden=isLast(key);
      const line=stack&&!focus?fingerPlaces(stack):{},taken=18*!!line.start+18*!!line.end+44*!!line.above;
      for(const side of ['start','end','above'])element.classList.toggle(`line-${side}`,!!line[side]);
      element.classList.toggle('tight',taken>0&&box.w<taken+52+90*stack.tabs.length);
    }
    drawSeams(focus?[]:drawn.seams);
    // What had the focus went away. A name that was drawn anew gets it back; a panel or a line made room for the question,
    // so the question gets it.
    if(held&&!focus&&!(held.isConnected&&held.closest('.panel[data-on],.seam'))){
      const next=[held.dataset.tab,asking].find(key=>showing.includes(key));
      if(next)focusTab(next);
    }
    drawMenu();
    reset.disabled=!focus&&same(saved(),FIRST[mode()]);
    onChange();
    moving??=requestAnimationFrame(trackMove);
  }
  function trackMove() {
    moving=null;onMove();
    const sliding=dock.getAnimations({subtree:true}).some(({effect})=>effect.target.classList.contains('panel'));
    dock.classList.toggle('sliding',sliding);
    if(sliding)moving=requestAnimationFrame(trackMove);
  }

  // ---- the Panels menu ----
  const items=PANELS.map(key=>{
    const item=make('button','',{type:'button',textContent:NAMES[key],tabIndex:-1});
    item.setAttribute('role','menuitemcheckbox');
    item.onclick=()=>listed().includes(key)?hidePanel(key):showPanel(key);
    return item;
  });
  menu.append(...items);
  function drawMenu() {
    const list=listed();
    items.forEach((item,i)=>{
      const ticked=list.includes(PANELS[i]);
      item.setAttribute('aria-checked',ticked);
      item.setAttribute('aria-disabled',ticked&&isLast(PANELS[i]));
    });
  }
  menu.addEventListener('keydown',event=>{
    const at=items.indexOf(document.activeElement);
    const to={ArrowDown:at+1,ArrowUp:at-1,Home:0,End:-1}[event.key];
    if(to===undefined)return;
    event.preventDefault();items.at(to%items.length).focus();
  });
  reset.onclick=()=>{lent=null;left=false;change(()=>FIRST[mode()]);};

  // ---- dragging ----
  /** Follow one pointer until it lets go. `end(true)` is a normal release, `end(false)` a cancelled one: also when the
      window crossed the phone width, because the drag belongs to the layout it started in. */
  function follow(event,move,end) {
    stopDrag?.(false);
    const began=mode();
    const stop=done=>{
      stopDrag=null;controller.abort();end(done);
    },controller=new AbortController(),options={signal:controller.signal};
    const mine=handler=>next=>{if(next.pointerId===event.pointerId)began===mode()?handler(next):stop(false);};
    stopDrag=stop;
    document.addEventListener('pointermove',mine(move),options);
    document.addEventListener('pointerup',mine(()=>stop(true)),options);
    document.addEventListener('pointercancel',mine(()=>stop(false)),options);
    window.addEventListener('blur',()=>stop(false),options);
    window.addEventListener('keydown',next=>{
      if(next.key!=='Escape')return;
      next.preventDefault();next.stopPropagation();stop(false);
    },{...options,capture:true});
  }
  function dragPanel(event,key) {
    const from=layout();
    let lifted=false,target=null;
    const move=({clientX,clientY})=>{
      if(!lifted&&Math.hypot(clientX-event.clientX,clientY-event.clientY)<DRAG_START)return;
      const dockBox=dock.getBoundingClientRect(),x=clientX-dockBox.left,y=clientY-dockBox.top,w=dock.clientWidth,h=dock.clientHeight;
      if(!lifted){
        lifted=true;ghost.textContent=NAMES[key];ghost.hidden=false;
        document.body.classList.add('moving-panel');event.target.classList.add('lifted');
      }
      ghost.style.translate=`${x+12}px ${y+12}px`;
      target=pointerTarget(from,key,x,y,w,h);
      hint.hidden=!target;
      if(target)setBox(hint,arrange(drop(from,key,target),w,h).panels[key]);
    };
    follow(event,move,done=>{
      hint.hidden=ghost.hidden=true;
      document.body.classList.remove('moving-panel');event.target.classList.remove('lifted');
      if(done&&target)bringUp(key,own=>drop(own,key,target));
    });
  }
  function dragSeam(event,seam) {
    const began=mode(),own=saved(),open=among(),before=lent,line=drawn.seams[seams.indexOf(seam)],row=line.dir==='row';
    seam.classList.add('held');document.body.dataset.resizing=line.dir;
    const move=next=>moveLine(line,row?next.clientX-event.clientX:next.clientY-event.clientY,own,open);
    follow(event,move,done=>{
      seam.classList.remove('held');delete document.body.dataset.resizing;
      if(!done){layouts[began]=own;lent=began===mode()?before:null;}
      endLine();
    });
  }
  dock.addEventListener('pointerdown',event=>{
    if(event.button||!event.isPrimary)return;
    const tab=event.target.closest('.panel-tab'),seam=event.target.closest('.seam');
    if(tab)dragPanel(event,tab.dataset.tab);
    else if(seam)dragSeam(event,seam);
  });
  // A mouse press on a name must not take the focus: the player and transcript keys keep working after a drag.
  dock.addEventListener('mousedown',event=>{if(event.target.closest('.panel-tab,.seam'))event.preventDefault();});
  dock.addEventListener('click',event=>{
    const tab=event.target.closest('.panel-tab')?.dataset.tab;
    if(!tab)return;
    if(!onScreen().includes(tab))showPanel(tab);
    else if(left&&tab===asking){left=false;giveRoom();draw();} // Back to the question: nothing to save.
  });

  // ---- keyboard ----
  const focusTab=key=>dock.querySelector(`.panel[data-on] [data-tab=${key}]`).focus({preventScroll:true});
  dock.addEventListener('keydown',event=>{
    const side=SIDE_OF[event.key],tab=event.target.closest('.panel-tab')?.dataset.tab,seam=event.target.closest('.seam');
    if(!side||!tab&&!seam||event.ctrlKey||event.metaKey||event.altKey)return;
    const row=side==='left'||side==='right',back=side==='left'||side==='top';
    if(tab&&event.shiftKey){
      event.preventDefault();
      const target=keyTarget(layout(),tab,side,dock.clientWidth,dock.clientHeight);
      if(target){bringUp(tab,own=>drop(own,tab,target));focusTab(tab);}
    }else if(tab){
      const list=drawn.stacks.find(({tabs})=>tabs.includes(tab)).tabs;
      if(!row||list.length===1)return;
      event.preventDefault();
      const next=list.at((list.indexOf(tab)+(back?-1:1))%list.length);
      showPanel(next);focusTab(next);
    }else{
      const line=drawn.seams[seams.indexOf(seam)];
      if(row!==(line.dir==='row'))return;
      event.preventDefault();
      const step=(event.shiftKey?.1:.02)*(line.before+line.after);
      moveLine(line,Math.round(back?-step:step));endLine();
    }
  });

  const refit=()=>{giveRoom();draw({still:true});},redraw=()=>{stopDrag?.(false);refit();};
  narrow.addEventListener('change',()=>{stopDrag?.(false);lent=null;refit();});
  document.addEventListener('fullscreenchange',()=>{leaving=false;redraw();});
  new ResizeObserver(()=>asking?redraw():refit()).observe(dock);

  return {
    start:()=>draw({still:true}),
    /** Bring a panel on screen, also out of theater or from behind another tab. */
    show(key) {if(!onScreen().includes(key))showPanel(key);},
    isOnScreen:key=>onScreen().includes(key),
    /** Show a panel for as long as something in it needs an answer, without changing the saved layout. Null ends it. */
    need(key) {
      if(needed===key&&asking===key){giveRoom();draw();return;}
      stopDrag?.(false);
      needed=asking=key;lent=null;left=false;giveRoom();draw();
    },
    setTheater(on) {if(theater!==on){theater=on;draw();}},
  };
}
