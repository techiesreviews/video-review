// The hosted page in a check: the files of web/ as https://review.example, with no network behind it.
/** The route handler for a page or context. */
export function serveWeb(route){
  const {hostname,pathname}=new URL(route.request().url());
  if(hostname!=='review.example')return route.abort();
  if(pathname==='/api/local')return route.fulfill({json:{local:false}});
  return route.fulfill({path:'web'+(pathname==='/'?'/index.html':pathname)});
}
/** Imports a made-up backup through the More menu. */
export async function load(page,data){
  await page.locator('#moreBtn').click();
  const file=page.waitForEvent('filechooser');
  await page.locator('#importBtn').click();
  await (await file).setFiles({name:'review.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
}
