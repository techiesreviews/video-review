// How the tool writes a time, for the browser and the hosted Worker. time_format.py writes the same for the Python
// scripts, and tests/fixtures/time-format-cases.json is run against both, so a time reads the same everywhere.

const pad=(value,width)=>String(value).padStart(width,'0');
/** Whole milliseconds, halves up, never below zero. */
const wholeMs=ms=>Math.max(0,Math.round(ms));

/** "01:02:03.456" for exports and agents; separator "," gives an SRT timestamp, "." a VTT one. */
export function timecode(ms,separator='.'){
  ms=wholeMs(ms);
  return `${pad(Math.floor(ms/3600000),2)}:${pad(Math.floor(ms/60000)%60,2)}:${pad(Math.floor(ms/1000)%60,2)}${separator}${pad(ms%1000,3)}`;
}

/**
 * "1:02" or "1:02:03" for people to read.
 * places: 0, or 3 to add ".456". hours: false keeps counting minutes past 59 ("75:23").
 */
export function clock(ms,{places=0,hours=true}={}){
  if(places!==0&&places!==3)throw RangeError('A clock shows 0 or 3 digits of milliseconds.');
  ms=wholeMs(ms);
  const h=hours?Math.floor(ms/3600000):0,m=Math.floor(ms/60000)-h*60;
  const head=h?`${h}:${pad(m,2)}`:String(m);
  return `${head}:${pad(Math.floor(ms/1000)%60,2)}`+(places?`.${pad(ms%1000,3)}`:'');
}

/** The frame shown at a time, halves up. */
export function frame(ms,fps){return Math.round(ms*fps/1000);}
