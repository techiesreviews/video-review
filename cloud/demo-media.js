// The small, public demo video needs byte ranges for browser seeking. The asset binding may return its full body for
// a Range request, so the Worker supplies the requested bytes while leaving ordinary asset responses streamed.
export async function demoMedia(request,assets){
  const incoming=request.headers.get('Range'),headers=new Headers(request.headers);headers.delete('Range');
  const response=await assets.fetch(new Request(request,{headers}));
  if(response.status!==200)return response;
  const output=new Headers(response.headers);output.set('Accept-Ranges','bytes');
  if(request.method!=='GET'||!incoming)return new Response(response.body,{status:response.status,headers:output});
  const condition=request.headers.get('If-Range');
  if(condition&&condition!==response.headers.get('ETag'))return new Response(response.body,{status:200,headers:output});
  const match=incoming.match(/^bytes=(\d*)-(\d*)$/);
  if(!match||!match[1]&&!match[2])return new Response(response.body,{status:200,headers:output});
  const bytes=await response.arrayBuffer(),size=bytes.byteLength;
  let first=match[1]?Number(match[1]):Math.max(0,size-Number(match[2])),last=match[1]&&match[2]?Math.min(Number(match[2]),size-1):size-1;
  if(!Number.isSafeInteger(first)||!Number.isSafeInteger(last)||first>=size||last<first||!match[1]&&Number(match[2])===0){
    output.set('Content-Range',`bytes */${size}`);output.set('Content-Length','0');return new Response(null,{status:416,headers:output});
  }
  output.set('Content-Range',`bytes ${first}-${last}/${size}`);output.set('Content-Length',String(last-first+1));
  return new Response(bytes.slice(first,last+1),{status:206,headers:output});
}
