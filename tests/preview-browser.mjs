// Exercise both hosted pages with synthetic sessions. No real network or clipboard access.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {previewPage} from '../scripts/preview.mjs';
const {chromium} = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const html = readFileSync('web/index.html', 'utf8');
const browser = await chromium.launch();
try {
  for (const preview of [false, true]) {
    const page = await browser.newPage();
    const host = preview ? 'preview.example' : 'regular.example';
    await page.route('**/*', route => {
      const {hostname, pathname} = new URL(route.request().url());
      if (hostname !== host) return route.abort();
      if (pathname === '/api/local') return route.fulfill({json:{local:false}});
      if (pathname === '/') return route.fulfill({contentType:'text/html', body:preview ? previewPage(html, 'a'.repeat(40)) : html});
      return route.fulfill({path:'web' + pathname});
    });
    await page.routeWebSocket('**/api/tab/**', socket => socket.onMessage(data => {
      if (JSON.parse(data).type === 'hello') socket.send(JSON.stringify({type:'status', agents:[], connected:false}));
      else socket.send(JSON.stringify({type:'token', token:'fixture'}));
    }));
    await page.addInitScript(() => {
      navigator.clipboard.writeText = async text => {
        window.names = [text.match(/http (video-review-\w+)/)[1], text.match(/mcp_servers\.(\w+)/)[1]];
      };
    });
    await page.goto('https://' + host);
    await page.getByRole('button', {name:'Connect agent'}).waitFor();
    assert.equal(await page.locator('.preview-version').count(), Number(preview));
    if (preview) {
      await page.locator('h1').evaluate(h => h.textContent = 'A long video title '.repeat(30));
      for (const width of [320, 375, 376, 390, 650, 1280]) {
        await page.setViewportSize({width, height:800});
        assert.ok(await page.evaluate(() => {
          const range = document.createRange();
          range.selectNodeContents(document.querySelector('.preview-version'));
          const label = range.getBoundingClientRect();
          return label.right <= document.querySelector('#agentBtn').getBoundingClientRect().left &&
            label.top >= 0 && document.querySelector('#libraryBtn').getBoundingClientRect().bottom <= 72;
        }), 'Header fits at ' + width);
      }
    }
    await page.locator('#agentBtn').click();
    await page.waitForFunction(() => window.names);
    assert.deepEqual(await page.evaluate(() => window.names), preview ?
      ['video-review-preview','video_review_preview'] : ['video-review-web','video_review_web']);
    await page.close();
  }
  console.log('Header fits and agent names stay separate.');
} finally {
  await browser.close();
}
