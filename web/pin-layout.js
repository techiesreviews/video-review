// Where the author letters on the timeline go. Two comments can be minutes apart in a long video and still land on the
// same few pixels, so this works with screen positions, never with time.

/**
 * Start positions for markers that each want to be at wanted[i], in this order, with at least gaps[i] between the starts of
 * i and i+1, and all of them from 0 to room. Markers that fit stay exactly where they are; a crowded group moves apart
 * around its own middle. When the timeline is too short for all the gaps, every gap shrinks by the same share.
 */
export function spreadMarkers(wanted,gaps,room){
  const total=gaps.reduce((sum,gap)=>sum+gap,0),share=total>room?room/total:1,before=[0];
  for(const gap of gaps)before.push(before.at(-1)+gap*share);
  // Without the gaps, "far enough apart" only means "not out of order": a marker that is joins the group before it.
  const groups=[];
  wanted.forEach((at,i)=>{
    let group={sum:at-before[i],size:1};
    while(groups.length&&groups.at(-1).sum/groups.at(-1).size>group.sum/group.size){const last=groups.pop();group={sum:last.sum+group.sum,size:last.size+group.size};}
    groups.push(group);
  });
  const end=room-before[wanted.length-1];
  return groups.flatMap(({sum,size})=>Array(size).fill(Math.max(0,Math.min(end,sum/size)))).map((at,i)=>at+before[i]);
}

/** Groups nearby runs when individual targets cannot fit, or would move more than six marker widths from their time. */
export function crowdedMarkerGroups(wanted,gaps,room){return groupedMarkerLayout(wanted,gaps,room).groups;}

/** A grouped run takes one marker's room. Recheck the remaining letters after each reduction, so a group never keeps
 *  pushing a distant comment and an unrelated pair that already fits stays as its own author letters. */
export function groupedMarkerLayout(wanted,gaps,room){
  const runs=[];let run=[];
  const finish=()=>{if(run.length>1)runs.push(run);run=[];};
  wanted.forEach((at,i)=>{if(i&&(at-wanted[i-1]>17||at-wanted[run[0]]>34))finish();run.push(i);});finish();
  const selected=new Set();
  const pack=()=>{
    const groups=runs.filter((_,i)=>selected.has(i)),byStart=new Map(groups.map(group=>[group[0],group])),slots=[];
    for(let i=0;i<wanted.length;){const members=byStart.get(i)||[i];slots.push(members);i=members.at(-1)+1;}
    const desired=slots.map(group=>(wanted[group[0]]+wanted[group.at(-1)])/2);
    const spaces=slots.slice(1).map((group,i)=>group.length>1||slots[i].length>1?17:gaps[slots[i].at(-1)]);
    const packed=spreadMarkers(desired,spaces,room),places=[];
    slots.forEach((group,i)=>group.forEach(index=>{places[index]=packed[i];}));
    return {groups,places,needed:spaces.reduce((sum,gap)=>sum+gap,0)};
  };
  let result=pack();
  const moved=i=>Math.abs(result.places[i]-wanted[i])>102;
  while(result.needed>room||result.places.some((_,i)=>moved(i))){
    const available=runs.map((group,i)=>({group,i})).filter(({i})=>!selected.has(i));
    const pushed=available.filter(({group})=>group.some(moved));
    let next=(result.needed>room?available:pushed).sort((a,b)=>b.group.length-a.group.length)[0];
    if(!next){
      const far=wanted.map((_,i)=>i).filter(moved),distance=group=>Math.min(...group.flatMap(i=>far.map(j=>Math.abs(wanted[i]-wanted[j]))));
      next=available.sort((a,b)=>distance(a.group)-distance(b.group)||b.group.length-a.group.length)[0];
    }
    if(!next)return {groups:result.groups,places:result.places};
    selected.add(next.i);result=pack();
  }
  return {groups:result.groups,places:result.places};
}

/** Moves the letters in #pins aside where two authors would cover each other. A range keeps its bar at its true times. */
export function spreadPins(pins){
  // From left to right by frame. On one frame the reviewer comes first.
  const frame=letter=>Number(letter.parentElement.dataset.frame),agent=letter=>Number(letter.textContent==='AI');
  const letters=[...pins.querySelectorAll('.pin-author')].sort((a,b)=>frame(a)-frame(b)||agent(a)-agent(b)),width=pins.clientWidth;
  for(const letter of letters){
    const pin=letter.parentElement;
    pin.style.removeProperty('--nudge');pin.classList.remove('pin-group-member');pin.removeAttribute('aria-hidden');pin.groupMembers=null;pin.removeAttribute('aria-haspopup');pin.removeAttribute('aria-expanded');pin.tabIndex=0;
    letter.dataset.author??=letter.textContent;letter.textContent=letter.dataset.author;
    pin.dataset.label??=pin.getAttribute('aria-label');pin.setAttribute('aria-label',pin.dataset.label);
  }
  if(!width||!letters.length)return;
  const left=pins.getBoundingClientRect().left,boxes=letters.map(letter=>letter.getBoundingClientRect()),size=boxes[0].width;
  const wanted=boxes.map(box=>box.left-left);
  // Comments by one author may overlap, as long as half of each letter stays free to press.
  const gaps=letters.slice(1).map((letter,i)=>letter.textContent===letters[i].textContent?Math.ceil(size/2):size);
  const {groups,places}=groupedMarkerLayout(wanted,gaps,width-size);
  places.forEach((at,i)=>{
    const nudge=at-wanted[i];
    if(Math.abs(nudge)>.05)letters[i].parentElement.style.setProperty('--nudge',nudge+'px');
  });
  for(const group of groups){
    const members=group.map(i=>letters[i].parentElement),first=members[0];
    first.groupMembers=members;first.setAttribute('aria-haspopup','true');first.setAttribute('aria-expanded','false');
    letters[group[0]].textContent='…';first.setAttribute('aria-label','Choose comment at this time');
    for(const pin of members.slice(1)){pin.classList.add('pin-group-member');pin.setAttribute('aria-hidden','true');pin.tabIndex=-1;}
  }
}
