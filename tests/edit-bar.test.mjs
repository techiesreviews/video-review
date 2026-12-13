import test from 'node:test';
import assert from 'node:assert/strict';
import {barKey,suggestion,recentNotes,nextWordAfterDelete,sentLine,afterDelete,broughtBackLine,QUICK_PHRASES,barSpot,barSpotOffWords,deletedIds,cutsToRestore,lastCutGroup,pauseOfCut} from '../web/edit-bar-core.js';

const key=(k,extra={})=>({key:k,...extra});

test('Delete and Backspace remove the words only when the box is empty',()=>{
  assert.equal(barKey(key('Delete'),{value:''}),'delete');
  assert.equal(barKey(key('Backspace'),{value:''}),'delete');
  assert.equal(barKey(key('Backspace'),{value:'tighten'}),null,'typed text then Backspace only edits the text');
  assert.equal(barKey(key('Delete'),{value:' '}),null,'a lone space is still text');
});
test('holding Backspace does not keep eating words, and modifiers are left alone',()=>{
  assert.equal(barKey(key('Backspace',{repeat:true}),{value:''}),null);
  assert.equal(barKey(key('Backspace',{ctrlKey:true}),{value:''}),null);
  assert.equal(barKey(key('Delete',{altKey:true}),{value:''}),null);
});
test('Tab takes the suggestion only when there is one, so Tab still moves focus otherwise',()=>{
  assert.equal(barKey(key('Tab'),{value:'sho',suggestion:'shorten this',caretAtEnd:true}),'accept');
  assert.equal(barKey(key('Tab'),{value:'sho',suggestion:'',caretAtEnd:true}),null);
  assert.equal(barKey(key('Tab',{shiftKey:true}),{value:'sho',suggestion:'shorten',caretAtEnd:true}),null,'Shift+Tab goes back');
  assert.equal(barKey(key('Tab'),{value:'sho',suggestion:'shorten',caretAtEnd:false}),null,'not at the end of the text');
  assert.equal(barKey(key('ArrowRight'),{value:'sho',suggestion:'shorten',caretAtEnd:true}),'accept');
});
test('Enter sends typed text, never an empty box, and Shift+Enter does not send',()=>{
  assert.equal(barKey(key('Enter'),{value:'Tighten this'}),'send');
  assert.equal(barKey(key('Enter'),{value:'   '}),null);
  assert.equal(barKey(key('Enter'),{value:''}),null);
  assert.equal(barKey(key('Enter',{shiftKey:true}),{value:'x'}),null);
  assert.equal(barKey(key('Enter',{isComposing:true}),{value:'x'}),null,'an input method is still composing');
});
test('Space in an empty box still plays and pauses; inside text it is a space',()=>{
  assert.equal(barKey(key(' '),{value:''}),'play');
  assert.equal(barKey(key(' '),{value:'two'}),null);
  assert.equal(barKey(key(' ',{shiftKey:true}),{value:''}),null);
});
test('Escape clears the text first, then the selection',()=>{
  assert.equal(barKey(key('Escape'),{value:'half a note'}),'clear-text');
  assert.equal(barKey(key('Escape'),{value:''}),'clear-selection');
});
test('Ctrl+Z in an empty box undoes the last cut; with text it is left to the box',()=>{
  assert.equal(barKey(key('z',{ctrlKey:true}),{value:''}),'undo');
  assert.equal(barKey(key('z',{ctrlKey:true}),{value:'abc'}),null);
});
test('suggestion completes what was typed, newest note first, ignoring case',()=>{
  assert.equal(suggestion('sho',[],QUICK_PHRASES),'shorten this pause, keep the breath','a phrase continues the typed letters');
  assert.equal(suggestion('SHO',['shorten the intro'],QUICK_PHRASES),'SHOrten the intro','recent notes win and the typed case is kept');
  assert.equal(suggestion('',['anything']),'');
  assert.equal(suggestion('zzz',['abc'],QUICK_PHRASES),'');
  assert.equal(suggestion('Remove this passage',[],QUICK_PHRASES),'','a finished phrase has nothing left to suggest');
});
test('every quick phrase can be reached from its first letters',()=>{
  for(const phrase of QUICK_PHRASES){const got=suggestion(phrase.slice(0,3),[],QUICK_PHRASES);assert.ok(got.toLowerCase().startsWith(phrase.slice(0,3).toLowerCase()));}
});
test('recent notes are the reviewer’s own words, newest first, without app-written sentences or duplicates',()=>{
  const comments=[{text:'Old one here'},{text:'Remove from cut: “um”'},{text:'Tighten the intro'},{text:'tighten the intro'},{text:'ab'},{text:'Undid this preview removal; keep the passage.'}];
  assert.deepEqual(recentNotes(comments),['tighten the intro','Old one here']);
});
test('after a delete the selection moves to the next kept word, else the one before',()=>{
  const words=['a','b','c','d','e'].map(id=>({id}));
  assert.equal(nextWordAfterDelete(words,['b','c'],1,2),3);
  assert.equal(nextWordAfterDelete(words,['b','c','d','e'],1,4),0,'nothing after: step back');
  assert.equal(nextWordAfterDelete(words,['c','d'],2,3),4);
  assert.equal(nextWordAfterDelete(words,['a','b','c','d','e'],0,4),-1);
  assert.equal(nextWordAfterDelete(words,['c','d','e'],2,2),1,'skips words that were removed earlier, then steps back');
});
test('the status line is honest about the agent',()=>{
  assert.match(sentLine(null),/Agent status unavailable/);assert.match(sentLine(null),/saved/);
  assert.match(sentLine(false),/No agent connected/);assert.match(sentLine(false),/saved/);
  assert.match(sentLine(true),/Sent to your agent/);
  assert.equal(sentLine('demo'),'Your note is saved in this demo.');
});
test('a long recent note is still a suggestion; only the browser bar hides one that does not fit',()=>{
  const long='Please keep the whole sentence here because the punchline only lands when the setup before it is complete and unhurried okay';
  assert.equal(suggestion(long.slice(0,30),recentNotes([{text:long}])),long);
});

// Where the bar goes (TOOLS-129): next to the selected words, like the script editor's bar, and always on screen.
const box=(top,left,height=30,width=60)=>({top,left,bottom:top+height,right:left+width,height,width});
const room={w:420,h:60,top:80,vw:1440,vh:900,line:40};
test('the bar sits just below the selected words when there is room, lined up with the last line',()=>{
  const spot=barSpot({...room,first:box(200,300),last:box(240,120)});
  assert.deepEqual(spot,{x:116,y:278});
});
test('near the bottom it goes above the words, one line clear so the line above stays readable',()=>{
  const spot=barSpot({...room,first:box(800,300),last:box(820,300)});
  assert.equal(spot.y,800-40-8-60,'above the words with one line of room');
  assert.equal(spot.x,296,'lined up with the first line');
});
test('with no room for a clear line it sits right above the words',()=>{
  const spot=barSpot({...room,first:box(160,300),last:box(850,300)});
  assert.equal(spot.y,160-8-60);
});
test('when the words fill the window the bar goes to the end with more room, still on screen',()=>{
  assert.equal(barSpot({...room,first:box(90,300),last:box(870,300)}).y,room.top+8,'more room above: at the top');
  assert.equal(barSpot({...room,first:box(130,300),last:box(800,300)}).y,room.vh-8-room.h,'more room below: at the bottom');
});
test('the bar never leaves the window sideways or goes under the header',()=>{
  assert.equal(barSpot({...room,first:box(200,1400),last:box(200,1400)}).x,1440-420-8,'pulled back from the right edge');
  assert.equal(barSpot({...room,first:box(200,0),last:box(200,0)}).x,8,'kept off the left edge');
  assert.ok(barSpot({...room,first:box(20,300),last:box(30,300),vh:120}).y>=room.top+8,'never under the header');
});
test('when the transcript is too short to keep the bar off the words, it may reach past the transcript to the window end',()=>{
  // A phone: the words area ends at 366 and the window at 844.
  const words={first:box(259,113,35,69),last:box(259,113,35,69),w:374,h:73,top:188,vw:390,line:44};
  const inside=barSpot({...words,vh:366});
  assert.ok(inside.y<294&&inside.y+73>259,'inside the words area alone it would cover the word');
  assert.deepEqual(barSpotOffWords({...words,end:366,seenEnd:844}),{x:8,y:302},'so it goes just below the word instead');
  assert.deepEqual(barSpotOffWords({...room,first:box(200,300),last:box(240,120),end:900,seenEnd:900}),{x:116,y:278},'with room, nothing changes');
});
test('in a low Text panel the bar goes right above the words, over the search row, so Undo cut below stays free',()=>{
  // The first layout at 1280 by 720: the panel starts at 525, the words area is 605 to 681 and Undo cut is below it.
  const words={first:box(630,310,20,25),last:box(630,310,20,25),w:480,h:73,top:605,vw:946,line:30,end:681,seenEnd:720};
  const covers=y=>y<655&&y+73>630;
  assert.ok(covers(barSpot({...words,vh:681}).y),'inside the words area alone it would cover the word');
  const {y}=barSpotOffWords({...words,panelTop:525});
  assert.ok(y>=525&&y+73<=630,`above the word and inside the panel (${y})`);
  assert.ok(barSpotOffWords({...words,panelTop:555}).y<=720-73,'with no room above it stays in what is seen');
});
test('with the selected words scrolled away, the bar leaves the few lines of a low Text panel free',()=>{
  // The first layout on a phone: the panel starts at 540 and the words area is 682 to 767.
  const gone={first:box(640,120,20,25),last:box(640,120,20,25),w:374,h:73,top:682,vw:390,line:32,end:767,seenEnd:844,panelTop:540};
  const {y}=barSpotOffWords(gone);
  assert.ok(y>=540&&y+73<=682,`over the search row (${y})`);
  const tall={...gone,end:1100,seenEnd:1200};
  assert.equal(barSpotOffWords(tall).y,barSpot({...tall,vh:1100}).y,'a taller panel keeps the bar in the words area');
});
test('a phone keyboard over the Text panel pushes the whole bar up into what is seen',()=>{
  // A 390 by 844 phone: the words area is 589 to 767, and with the keyboard open the screen ends at 544.
  const word=box(600,120,20,25),phone={first:word,last:word,w:374,h:81,top:589,vw:390,line:32,end:544,panelTop:540,seenTop:0};
  const {y}=barSpotOffWords({...phone,seenEnd:544});
  assert.ok(y>=0&&y+81<=544,`the whole bar is in sight (${y})`);
  // Scrolled down by the browser: what is seen then starts lower.
  const moved=barSpotOffWords({...phone,end:700,seenTop:300,seenEnd:700}).y;
  assert.ok(moved>=300&&moved+81<=700,`also in a scrolled screen (${moved})`);
  assert.equal(barSpotOffWords({...phone,seenTop:500,seenEnd:544}).y,500,'with less room than the bar is high, its top stays in sight');
});
// Deleted words stay in the transcript, marked; a selection of only deleted words can be brought back.
const edits=[{id:'e1',wordIds:['b','c'],kind:'words'},{id:'e2',wordIds:[],kind:'pause'},{id:'e3',wordIds:['e'],kind:'words'}];
test('deletedIds lists every deleted word once',()=>{
  assert.deepEqual([...deletedIds(edits)].sort(),['b','c','e']);
  assert.equal(deletedIds([]).size,0);
});
test('a selection of only deleted words names the cuts that bring it back; any kept word means nothing to restore',()=>{
  assert.deepEqual(cutsToRestore(edits,['b','c']).map(e=>e.id),['e1']);
  assert.deepEqual(cutsToRestore(edits,['c','e']).map(e=>e.id),['e1','e3'],'two cuts, both come back');
  assert.deepEqual(cutsToRestore(edits,['b','d']),[],'d is still in the cut, so this is a selection to delete');
  assert.deepEqual(cutsToRestore(edits,[]),[],'a pause or join selection has no words to restore');
});
test('a cut with no words belongs to one pause: the one it lies in, or inside a word the nearer pause beside that word',()=>{
  const around=[{startMs:100,endMs:800},{startMs:1100,endMs:1800}];
  assert.equal(pauseOfCut(around,{startMs:850,endMs:1050}),1,'in the pause between the words');
  assert.equal(pauseOfCut(around,{startMs:1200,endMs:1300}),1,'early in the second word: the pause before it');
  assert.equal(pauseOfCut(around,{startMs:1600,endMs:1700}),2,'late in the second word: the pause after it, to the end');
  assert.equal(pauseOfCut(around,{startMs:600,endMs:700}),1,'late in the first word: the pause after it');
  assert.equal(pauseOfCut(around,{startMs:150,endMs:250}),0,'early in the first word: the pause from the start');
  assert.equal(pauseOfCut(around,{startMs:1400,endMs:1500}),2,'right in the middle of a word: the pause after it');
  assert.equal(pauseOfCut(around,{startMs:0,endMs:60}),0);
  assert.equal(pauseOfCut(around,{startMs:1900,endMs:2000}),2);
});
test('the pieces of one Delete share its note, so Ctrl+Z brings them all back at once',()=>{
  assert.equal(lastCutGroup([{commentId:'x'},{commentId:'y'},{commentId:'y'}]),2);
  assert.equal(lastCutGroup([{commentId:'y'},{commentId:null},{commentId:null}]),1,'cuts without a note are undone one by one');
  assert.equal(lastCutGroup([{commentId:'x'}]),1);
  assert.equal(lastCutGroup([]),0);
});

test('after a Delete the words after the cut stay selected, with any letters typed during the save',()=>{
  assert.deepEqual(afterDelete({next:7,draft:'tigh'}),{show:'next',draft:'tigh',focus:'bar'});
  assert.deepEqual(afterDelete({next:0,draft:''}),{show:'next',draft:'',focus:'bar'});
});
test('deleting the very last words keeps letters typed during the save, on the words just deleted',()=>{
  assert.deepEqual(afterDelete({next:-1,draft:'tigh',wasWords:true}),{show:'deleted',draft:'tigh',focus:'bar'});
});
test('deleting the very last words with nothing typed puts the focus on the words, not nowhere',()=>{
  assert.deepEqual(afterDelete({next:-1,draft:'',wasWords:true}),{show:'none',draft:'',focus:'words'});
  assert.deepEqual(afterDelete({next:-1,draft:'  ',wasWords:true}),{show:'none',draft:'',focus:'words'},'spaces alone are not a note');
});
test('a deleted pause has no words to hold typed letters, so the focus goes back to the words',()=>{
  assert.deepEqual(afterDelete({next:-1,draft:'tigh',wasWords:false}),{show:'none',draft:'',focus:'words'});
});
test('Undo and Restore bring words back with one and the same line',()=>{
  assert.equal(broughtBackLine(),'Brought back.');
  assert.equal(broughtBackLine({noteResolved:true}),'Brought back. Its note is under Resolved.');
  assert.equal(broughtBackLine({selectedAgain:true}),'Brought back. Backspace deletes it again.');
  assert.equal(broughtBackLine({noteResolved:true,selectedAgain:true}),'Brought back. Its note is under Resolved. Backspace deletes it again.');
});
