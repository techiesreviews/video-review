// The player's speed list, what the arrow keys step, how the player writes the time, and how the settings are kept
// (web/player-settings.js; Lex's answers on TOOLS-580, docs/adr/0006 for the speeds).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as player from '../web/player-settings.js';

test('the speed menu offers exactly 0.5x, 1x and 2x',()=>{
  assert.deepEqual(player.SPEEDS,[0.5,1,2]);
  assert.deepEqual(player.SPEEDS.map(player.speedLabel),['0.5×','1×','2×']);
});

test('the arrow keys step one frame by default',()=>{
  // 30 fps: frame 30 is at 1000 ms, so the next frame is at 1033.33 ms and the one before at 966.67 ms.
  assert.equal(player.arrowStep(1000,1,{mode:'frame',fps:30}),31*1000/30);
  assert.equal(player.arrowStep(1000,-1,{mode:'frame',fps:30}),29*1000/30);
});

test('the arrow keys step one second when set to seconds',()=>{
  assert.equal(player.arrowStep(1000,1,{mode:'seconds',fps:30}),2000);
  assert.equal(player.arrowStep(1000,-1,{mode:'seconds',fps:30}),0);
});

test('the player writes min:sec by default',()=>{
  assert.deepEqual(player.playerTime(62500,{format:'clock',fps:25,durationMs:200000}),{current:'1:02.500',duration:'3:20',info:'frame 1563'});
});

test('the player writes frames when switched to frames',()=>{
  assert.deepEqual(player.playerTime(62500,{format:'frames',fps:25,durationMs:200000}),{current:'1563',duration:'5000 frames',info:'1:02.500'});
});

test('the settings start as frame steps, min:sec, no theater and the side panel shown',()=>{
  assert.deepEqual(player.readSettings(null),{arrows:'frame',time:'clock',theater:false,panel:true});
});

test('saved settings come back, and a broken or unknown value falls back to the start value',()=>{
  const store=new Map(),storage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,String(v))};
  player.saveSettings(storage,{arrows:'seconds',time:'frames',theater:true,panel:false});
  assert.deepEqual(player.readSettings(storage),{arrows:'seconds',time:'frames',theater:true,panel:false});
  store.set(player.SETTINGS_KEY,'{"arrows":"minutes","time":7,"theater":"yes"}');
  assert.deepEqual(player.readSettings(storage),{arrows:'frame',time:'clock',theater:false,panel:true});
  store.set(player.SETTINGS_KEY,'not json');
  assert.deepEqual(player.readSettings(storage),{arrows:'frame',time:'clock',theater:false,panel:true});
});

test('a browser that blocks storage still gets the start settings, and saving does not throw',()=>{
  const blocked={getItem(){throw Error('blocked');},setItem(){throw Error('blocked');}};
  assert.deepEqual(player.readSettings(blocked),{arrows:'frame',time:'clock',theater:false,panel:true});
  assert.doesNotThrow(()=>player.saveSettings(blocked,{arrows:'seconds',time:'clock',theater:false,panel:true}));
});
