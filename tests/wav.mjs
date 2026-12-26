/** A silent recording (mono, 16 bits) of this many frames. The samples start at byte 44. */
export function wav(rate,frames){
  const file=Buffer.alloc(44+frames*2);
  file.write('RIFF');file.writeUInt32LE(file.length-8,4);file.write('WAVEfmt ',8);file.writeUInt32LE(16,16);
  file.writeUInt16LE(1,20);file.writeUInt16LE(1,22);file.writeUInt32LE(rate,24);file.writeUInt32LE(rate*2,28);
  file.writeUInt16LE(2,32);file.writeUInt16LE(16,34);file.write('data',36);file.writeUInt32LE(frames*2,40);
  return file;
}
