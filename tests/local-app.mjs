/** Waits until the local app at base answers, `tries` times 100 ms at most. stopped: says that its process has ended.
 *  what: names the app in the error. */
export async function waitForApp(base,{tries,stopped=()=>false,what=`The local app at ${base}`}){
  for(let i=0;i<tries&&!stopped();i++){
    const ready=await fetch(base+'/api/local').then(reply=>reply.ok,()=>false); // Refused while the app is still starting.
    if(ready&&!stopped())return;
    await new Promise(done=>setTimeout(done,100));
  }
  throw Error(`${what} did not start`);
}
