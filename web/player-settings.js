// The player's settings: the speed list, what the arrow keys step, how the player writes the time, theater and the
// side panel (Lex's answers on TOOLS-580; docs/adr/0006 for the speeds). Kept in this browser only.
import { clock, frame } from './time-format.js';

export const SPEEDS=[0.5,1,2];
export const speedLabel=rate=>`${rate}×`;

/** How far ← and → move in the "seconds" setting. j and l still jump five seconds. */
export const ARROW_SECONDS_MS=1000;
/** Where ← (direction -1) or → (+1) goes from a time: one frame, or one second. */
export function arrowStep(ms,direction,{mode,fps}){
  return mode==='seconds'?ms+direction*ARROW_SECONDS_MS:(frame(ms,fps)+direction)*1000/fps;
}

/** The player's clock: min:sec with the frame beside it, or the frame with min:sec beside it. */
export function playerTime(ms,{format,fps,durationMs}){
  if(format==='frames')return {current:String(frame(ms,fps)),duration:`${frame(durationMs,fps)} frames`,info:clock(ms,{places:3})};
  return {current:clock(ms,{places:3}),duration:clock(durationMs),info:`frame ${frame(ms,fps)}`};
}

export const SETTINGS_KEY='techies-review-player';
const CHOICES={arrows:['frame','seconds'],time:['clock','frames'],theater:[false,true],panel:[true,false]};
/** The saved settings; anything missing, unknown or unreadable takes its start value (the first choice). */
export function readSettings(storage){
  let saved={};
  try{saved=JSON.parse(storage?.getItem(SETTINGS_KEY))||{};}catch{} // blocked storage or a broken entry: the defaults apply
  return Object.fromEntries(Object.entries(CHOICES).map(([key,options])=>[key,options.includes(saved[key])?saved[key]:options[0]]));
}
export function saveSettings(storage,settings){
  try{storage.setItem(SETTINGS_KEY,JSON.stringify(settings));}catch{} // blocked or full storage: the choice works now, it is just not kept
}
