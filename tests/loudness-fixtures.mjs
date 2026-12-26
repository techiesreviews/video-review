import {HOP_MS,envelope} from '../web/cut-boundary.js';

/** Loudness for a clip of durationMs: silence, with each [startMs, endMs, dB] laid over it. */
export function drawn(durationMs,spans){
  const db=new Float32Array(Math.ceil(durationMs/HOP_MS)).fill(-80);
  for(const [a,b,level] of spans)for(let i=Math.floor(a/HOP_MS);i<Math.ceil(b/HOP_MS);i++)db[i]=level;
  return envelope(db);
}
export const word=(id,text,startMs,endMs)=>({id,text,startMs,endMs});
