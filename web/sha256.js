// SHA-256 of a whole file, read in stretches. The browser's own crypto.subtle needs all of the bytes at once, which a
// long video does not fit in.
const root=(n,power)=>{const r=n**(1/power);return (r-Math.floor(r))*2**32|0;};
const primes=[];for(let n=2;primes.length<64;n++)if(primes.every(p=>n%p))primes.push(n);
const K=Int32Array.from(primes,p=>root(p,3)),START=Int32Array.from(primes.slice(0,8),p=>root(p,2)),W=new Int32Array(64);

/** Mixes whole 64-byte blocks into the state h. */
function blocks(h,bytes){
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  for(let at=0;at<bytes.length;at+=64){
    for(let i=0;i<16;i++)W[i]=view.getInt32(at+i*4);
    for(let i=16;i<64;i++){const x=W[i-15],y=W[i-2];W[i]=W[i-16]+((x>>>7|x<<25)^(x>>>18|x<<14)^x>>>3)+W[i-7]+((y>>>17|y<<15)^(y>>>19|y<<13)^y>>>10);}
    let [a,b,c,d,e,f,g,k]=h;
    for(let i=0;i<64;i++){
      const one=k+((e>>>6|e<<26)^(e>>>11|e<<21)^(e>>>25|e<<7))+(e&f^~e&g)+K[i]+W[i]|0,two=((a>>>2|a<<30)^(a>>>13|a<<19)^(a>>>22|a<<10))+(a&b^a&c^b&c)|0;
      k=g;g=f;f=e;e=d+one|0;d=c;c=b;b=a;a=one+two|0;
    }
    h[0]+=a;h[1]+=b;h[2]+=c;h[3]+=d;h[4]+=e;h[5]+=f;h[6]+=g;h[7]+=k;
  }
}

/** One read of a file, given up after a minute without an answer (a drive that went away), so nothing waits for it for
 *  ever. The error is marked stuck; whatever the read still brings after that is not used. */
export function readInTime(read){
  let timer;const late=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Object.assign(Error('The video file could not be read: no answer for a minute. Check the drive it is on, then try again.'),{stuck:true})),60_000);});
  return Promise.race([read,late]).finally(()=>clearTimeout(timer));
}

/** The SHA-256 of a file (a Blob) as 64 hex digits. stretch is how many bytes are read at a time, a multiple of 64. */
export async function fileSha256(file,stretch=8<<20){
  const h=START.slice(),whole=file.size-file.size%64;
  for(let at=0;at<whole;at+=stretch)blocks(h,new Uint8Array(await readInTime(file.slice(at,Math.min(whole,at+stretch)).arrayBuffer())));
  const rest=new Uint8Array(await readInTime(file.slice(whole).arrayBuffer())),end=new Uint8Array(rest.length<56?64:128),view=new DataView(end.buffer);
  end.set(rest);end[rest.length]=0x80;view.setBigUint64(end.length-8,BigInt(file.size)*8n);blocks(h,end);
  return [...h].map(n=>(n>>>0).toString(16).padStart(8,'0')).join('');
}
