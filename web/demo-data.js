// Everything the demo shows, in one place. A change that adds something to the app adds it here too, in the same change,
// so the demo always has every feature ready to try (docs/adr/0010-the-demo.md).
// Made-up content only: this repository is public, so nothing here comes from a client, a sponsor or a real review.

// The spoken lines, as [start, end, text] in milliseconds. scripts/make-demo-video.mjs draws the same lines as captions.
export const LINES=[
  [500,2300,'This is a short demo video.'],
  [2800,4600,'The circle drops and bounces twice.'],
  [5300,7200,'Then a square slides across the frame.'],
  [7700,9600,'Um, it turns as it goes.'],
  [10300,12300,'Three shapes follow each other around.'],
  [12800,14600,'The music gets louder right here.'],
  [15300,17200,'Last, everything comes to a stop.'],
  [17700,19500,'Now try a comment of your own.'],
];

/** Each word of a line gets a share of its time by how long the word is. */
function timed([start,end,text]){
  const words=text.split(' '),letters=words.reduce((n,word)=>n+word.length+1,0);let at=start;
  return words.map(word=>{const startMs=Math.round(at);at+=(end-start)*(word.length+1)/letters;return {text:word,startMs,endMs:Math.round(at)};});
}
const words=LINES.flatMap(timed).map((word,i)=>({id:`demo-${i+1}`,...word,sourceStartMs:word.startMs+(word.startMs>=2400?2000:0),sourceEndMs:word.endMs+(word.startMs>=2400?2000:0)}));
const originalWords=[...words.map(word=>({...word,startMs:word.sourceStartMs,endMs:word.sourceEndMs})),...timed([2600,4000,'This sentence was removed.']).map((word,i)=>({id:`demo-removed-${i+1}`,...word}))].sort((a,b)=>a.startMs-b.startMs);
const um=words.find(word=>word.text==='Um,');

export const DEMO={
  video:{id:'demo-shapes',title:'Moving shapes',label:'Studio Helper · 01 Final',fps:30,durationMs:20000,keepRanges:[[0,72],[132,660]],fileName:'shapes.mp4',url:'/demo/shapes.mp4'},
  transcript:{label:'Demo transcript',revision:'demo',words,original:{sourceId:'demo-original',label:'Original demo recording',durationMs:22000,words:originalWords},cuts:[{id:'J1',atMs:5000},{id:'J2',atMs:10000},{id:'J3',atMs:15000}]},
  // author: "you" is Lex, "ai" is the agent. replies follow in order; one with status "done" resolves the comment.
  comments:[
    {author:'you',labels:['Edit'],startMs:500,text:'Try the dots on this crowded bit. Each note stays available.'},
    {author:'ai',labels:['Edit'],startMs:510,text:'Use a softer start for the music.'},
    {author:'you',labels:['Edit'],startMs:520,text:'Keep the opening caption easy to read.'},
    {author:'ai',labels:['Edit'],startMs:530,text:'Leave the circle visible under the caption.'},
    {author:'you',labels:['Edit'],startMs:540,text:'Check this first frame for a hard flash.'},
    {author:'ai',labels:['Edit'],startMs:550,text:'The first beat could land with the circle.'},
    {author:'you',labels:['Edit'],startMs:560,text:'Keep the opening colour consistent.'},
    {author:'ai',labels:['Edit'],startMs:570,text:'Crowded notes can be chosen one at a time.'},
    {author:'you',labels:['Edit'],startMs:580,text:'Keep the title inside the safe area.'},
    {author:'ai',labels:['Edit'],startMs:590,text:'Make the first shape easy to follow.'},
    {author:'you',labels:['Edit'],startMs:600,text:'Give the opening a little more room.'},
    {author:'ai',labels:['Edit'],startMs:610,text:'Check the contrast behind the words.'},
    {author:'you',labels:['Edit'],startMs:620,text:'Leave space around the caption.'},
    {author:'ai',labels:['Edit'],startMs:630,text:'Open Techies apps at the top left to try a different theme.'},
    {author:'you',labels:['Edit'],startMs:640,text:'Keep the bottom caption above the edge.'},
    {author:'ai',labels:['Edit'],startMs:650,text:'Use the same font size throughout.'},
    {author:'you',labels:['Edit'],startMs:660,text:'Avoid a sudden volume jump.'},
    {author:'ai',labels:['Edit'],startMs:670,text:'Keep the background colour steady.'},
    {author:'you',labels:['Edit'],startMs:680,text:'Match the caption to the spoken line.'},
    {author:'ai',labels:['Edit'],startMs:690,text:'Let the first shape settle before moving on.'},
    {author:'you',labels:['Edit'],startMs:700,text:'Check the music under the first sentence.'},
    {author:'ai',labels:['Edit'],startMs:710,text:'Keep the beginning simple.'},
    {author:'you',labels:['Important'],startMs:500,endMs:2300,text:'Hold this first line half a second longer. People need time to read it.'},
    {author:'ai',labels:['SFX'],startMs:3300,text:'The circle lands without a sound. Should I add a soft thud?',replies:[{author:'you',text:'Yes, a quiet one.'}]},
    {author:'you',labels:['Graphics'],startMs:5300,endMs:9600,text:'Make the square a bit bigger. It looks lost in all that space.',replies:[{author:'ai',text:'How big? I would make it as tall as the circle.'}]},
    {author:'ai',labels:['Edit'],startMs:um.startMs,endMs:um.endMs,text:'There is an “um” here. I can cut it.'},
    // elsewhere: what another tab saves on this comment during the first edit. asks: the version the agent wants to open during the first reply.
    {author:'you',labels:['Edit'],startMs:10300,text:'Edit this comment and save it. Another tab changes it at the same time.',elsewhere:'Edit this comment and save it. Another tab wrote this line.'},
    {author:'ai',labels:['Edit'],startMs:11300,text:'Type a reply here. While you type, I ask to open version 1.',asks:'demo-shapes.v1'},
    {author:'you',labels:['Music','Important'],startMs:12800,endMs:14600,text:'The music drowns out the words. Bring it down here.'},
    {author:'you',labels:['Graphics'],startMs:15300,text:'The timecode sat on top of the words here.',replies:[{author:'ai',text:'Moved it to the top corner.',status:'done'}]},
  ],
};

// Version 1 ended before the final sentence was complete. Version 2 restores the ending.
DEMO.olderVideo={...DEMO.video,id:'demo-shapes.v1',versionOf:DEMO.video.id,version:1,durationMs:18000,keepRanges:[[0,72],[132,600]],fileName:'shapes-v1.mp4',url:'/demo/shapes-v1.mp4'};
DEMO.olderTranscript={...DEMO.transcript,revision:'demo-v1',words:words.filter(word=>word.endMs<=18000)};
DEMO.olderComments=[{author:'you',labels:['Edit'],startMs:17500,text:'The ending is cut off. Keep the whole final sentence.',replies:[{author:'ai',text:'The complete ending is back in Version 2.',status:'done'}]}];
