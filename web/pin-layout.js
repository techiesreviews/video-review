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

/** Moves the letters in #pins aside where two authors would cover each other. A range keeps its bar at its true times. */
export function spreadPins(pins){
  // From left to right by frame. On one frame the reviewer comes first.
  const frame=letter=>Number(letter.parentElement.dataset.frame),agent=letter=>Number(letter.textContent==='AI');
  const letters=[...pins.querySelectorAll('.pin-author')].sort((a,b)=>frame(a)-frame(b)||agent(a)-agent(b)),width=pins.clientWidth;
  for(const letter of letters)letter.parentElement.style.removeProperty('--nudge');
  if(!width||!letters.length)return;
  const left=pins.getBoundingClientRect().left,boxes=letters.map(letter=>letter.getBoundingClientRect()),size=boxes[0].width;
  const wanted=boxes.map(box=>box.left-left);
  // Comments by one author may overlap, as long as half of each letter stays free to press.
  const gaps=letters.slice(1).map((letter,i)=>letter.textContent===letters[i].textContent?Math.ceil(size/2):size);
  spreadMarkers(wanted,gaps,width-size).forEach((at,i)=>{
    const nudge=at-wanted[i];
    if(Math.abs(nudge)>.05)letters[i].parentElement.style.setProperty('--nudge',nudge+'px');
  });
}
