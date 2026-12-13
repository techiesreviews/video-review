// Makes web/demo/shapes.mp4, the demo's video: flat moving shapes, a timecode, captions and a little tune, all made here.
// Run it after a change to the lines or the length in web/demo-data.js:  node scripts/make-demo-video.mjs [ffmpeg]
// Needs an ffmpeg with libx264 and AAC, and Playwright's Chromium (npm ci, npx playwright install chromium).
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {DEMO,LINES} from '../web/demo-data.js';

const root=dirname(dirname(fileURLToPath(import.meta.url))),out=join(root,'web',DEMO.video.url),ffmpeg=process.argv[2]||'ffmpeg';
const {fps,durationMs}=DEMO.video,frames=Math.round(durationMs*fps/1000),WIDTH=1280,HEIGHT=720;

/** A plucked note, one for every half second, and a low note under it. Everything doubles from the "louder" line on. */
function tune(){
  const rate=48000,total=rate*durationMs/1000,samples=new Float32Array(total),louder=LINES.find(line=>line[2].includes('louder'))[0]/1000;
  const melody=[392,493.88,587.33,493.88,440,523.25,659.25,523.25],bass=[98,98,110,110];
  const note=(at,length,hz,volume)=>{
    for(let i=Math.round(at*rate);i<Math.min(total,(at+length)*rate);i++){const t=i/rate-at,fade=Math.min(1,t/.008)*Math.exp(-5*t/length);samples[i]+=volume*fade*(Math.sin(2*Math.PI*hz*t)+.3*Math.sin(4*Math.PI*hz*t));}
  };
  for(let beat=0;beat*.5<durationMs/1000-1;beat++){
    const at=beat*.5,loud=at>=louder-.3?2.6:1;
    note(at,.7,melody[beat%melody.length],.1*loud);
    if(beat%2===0)note(at,1,bass[(beat/2)%bass.length],.14*loud);
  }
  const data=Buffer.alloc(44+total*2);
  data.write('RIFF',0);data.writeUInt32LE(36+total*2,4);data.write('WAVEfmt ',8);data.writeUInt32LE(16,16);data.writeUInt16LE(1,20);data.writeUInt16LE(1,22);
  data.writeUInt32LE(rate,24);data.writeUInt32LE(rate*2,28);data.writeUInt16LE(2,32);data.writeUInt16LE(16,34);data.write('data',36);data.writeUInt32LE(total*2,40);
  samples.forEach((value,i)=>data.writeInt16LE(Math.round(Math.max(-1,Math.min(1,value))*32767),44+i*2));
  return data;
}

/** Runs in the page: window.draw(frame) paints one frame and returns it as a PNG. */
function prepare({fps,LINES,WIDTH,HEIGHT}){
  const canvas=Object.assign(document.createElement('canvas'),{width:WIDTH,height:HEIGHT}),c=canvas.getContext('2d');
  const INK='#1b1b24',PAPER='#f4efe6',ORANGE='#f5a665',VIOLET='#8d88ff',GREEN='#7fc8a9',FLOOR=520;
  const ease=x=>x<.5?4*x**3:1-(-2*x+2)**3/2,within=(t,a,b)=>Math.max(0,Math.min(1,(t-a)/(b-a)));
  const circle=(x,y,r,squash=0)=>{c.fillStyle=ORANGE;c.beginPath();c.ellipse(x,y+r*squash,r*(1+squash),r*(1-squash),0,0,7);c.fill();};
  const square=(x,y,size,turn=0)=>{c.save();c.translate(x,y);c.rotate(turn);c.fillStyle=VIOLET;c.fillRect(-size/2,-size/2,size,size);c.restore();};
  const triangle=(x,y,r,turn=0)=>{c.save();c.translate(x,y);c.rotate(turn);c.fillStyle=GREEN;c.beginPath();for(let i=0;i<3;i++)c.lineTo(r*Math.sin(i*2.0944),-r*Math.cos(i*2.0944));c.fill();c.restore();};
  const floor=()=>{c.fillStyle='#34343f';c.fillRect(160,FLOOR,WIDTH-320,4);};
  /** Height above the floor: it lands at 3.3 s, then bounces twice. */
  const height=t=>{
    if(t<2.5)return 300;if(t<3.3)return 300*(1-((t-2.5)/.8)**2);
    for(const [a,b,top] of [[3.3,4,130],[4,4.5,45]])if(t<b){const x=(t-a)/(b-a);return top*4*x*(1-x);}
    return 0;
  };
  // Where the three stand at the end, and where they are while they go round.
  const round=(t,i)=>{const angle=t*1.5+i*2.0944;return [640+230*Math.cos(angle),330+150*Math.sin(angle)];};
  const line=i=>[[640,FLOOR-70],[860,FLOOR-65],[420,FLOOR-47]][i];
  const slowing=t=>{const x=within(t,15.3,15.7);return Math.min(t,15.3)+.4*(x-x*x/2);};
  const trio=(t,place)=>{const [a,b,d]=[0,1,2].map(place),spin=1-ease(within(t,15.3,16.8));circle(...a,70);square(...b,130,spin*t*1.2);triangle(...d,94,spin*t*1.2);};
  window.draw=frame=>{
    const t=frame/fps;
    c.fillStyle=INK;c.fillRect(0,0,WIDTH,HEIGHT);
    if(t<5){floor();const h=height(t);circle(640,FLOOR-70-h,70,t>=3.3&&h<14?.12*(1-h/14)*Math.max(0,1-(t-3.3)/1.4):0);}
    else if(t<10){floor();const x=ease(within(t,5.2,9.6));square(230+820*x,FLOOR-45-110*Math.sin(Math.PI*within(t,7.6,9.4)),90,Math.PI*ease(within(t,7.6,9.4)));}
    else if(t<15)trio(t,i=>round(t,i));
    else{floor();const x=ease(within(t,15.3,16.8));trio(t,i=>{const [a,b]=round(slowing(t),i),[u,v]=line(i);return [a+(u-a)*x,b+(v-b)*x];});}
    const two=n=>String(n).padStart(2,'0'),spoken=LINES.find(([a,b])=>t*1000>=a&&t*1000<b+250);
    c.font='500 26px "IBM Plex Mono",monospace';c.textAlign='right';c.fillStyle='#a9a9b8';c.fillText(`00:${two(Math.floor(t))}:${two(frame%fps)}`,WIDTH-48,62);
    if(spoken){c.font='600 38px "DM Sans",sans-serif';c.textAlign='center';c.fillStyle=PAPER;c.fillText(spoken[2],640,632);}
    return canvas.toDataURL('image/png').slice(22);
  };
}

const work=await mkdtemp(join(tmpdir(),'demo-video-')),browser=await chromium.launch();
try{
  await mkdir(dirname(out),{recursive:true});await writeFile(join(work,'tune.wav'),tune());
  const page=await browser.newPage();await page.evaluate(prepare,{fps,LINES,WIDTH,HEIGHT});
  const encoder=spawn(ffmpeg,['-y','-v','error','-f','image2pipe','-c:v','png','-framerate',String(fps),'-i','-','-i',join(work,'tune.wav'),
    '-c:v','libx264','-pix_fmt','yuv420p','-crf','24','-preset','slow','-g',String(fps),'-c:a','aac','-b:a','96k','-t',String(durationMs/1000),'-movflags','+faststart','-map_metadata','-1',out],{stdio:['pipe','inherit','inherit']});
  const done=once(encoder,'close');
  for(let frame=0;frame<frames;frame++)if(!encoder.stdin.write(Buffer.from(await page.evaluate(n=>window.draw(n),frame),'base64')))await once(encoder.stdin,'drain');
  encoder.stdin.end();const [code]=await done;if(code)throw Error(`ffmpeg stopped with ${code}`);
  console.log(`Made ${out}`);
}finally{await browser.close();await rm(work,{recursive:true,force:true});}
