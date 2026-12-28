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
      else socket.send(JSON.stringify({type:'token', id:JSON.parse(data).id, token:'fixture'}));
    }));
    await page.addInitScript(() => {
      navigator.clipboard.writeText = async text => {
        window.names = [text.match(/http (video-review-\w+)/)[1], text.match(/mcp_servers\.(\w+)/)[1]];
      };
    });
    const fits = async name => {
      for (const width of [320, 360, 375, 390, 650, 651, 780, 781, 900, 1280]) {
        await page.setViewportSize({width, height:800});
        const problems = await page.evaluate(() => {
          const box = element => element.getBoundingClientRect();
          const range = document.createRange();
          range.selectNodeContents(document.querySelector('.preview-version'));
          const label = box(range), header = box(document.querySelector('header'));
          const overlaps = other => label.left < other.right - .5 && other.left < label.right - .5 &&
            label.top < other.bottom - .5 && other.top < label.bottom - .5;
          const found = [...document.querySelectorAll('button, select, a, input, .panel')]
            .filter(element => element.checkVisibility({visibilityProperty:true}) && overlaps(box(element)))
            .map(element => 'label covers ' + (element.id || element.className));
          if (label.top < header.top || label.bottom > header.bottom) found.push('label leaves the top bar');
          for (const button of document.querySelectorAll('header button, header #leaveDemo')) {
            const edge = box(button);
            if (edge.width && !button.closest('#libraryMenu') && (edge.top < header.top || edge.bottom > header.bottom || edge.right > innerWidth)) found.push(button.id + ' leaves the top bar');
          }
          return found;
        });
        assert.deepEqual(problems, [], name + ' at ' + width);
      }
    };
    await page.goto('https://' + host);
    await page.getByRole('button', {name:'Connect agent'}).waitFor();
    assert.equal(await page.locator('.preview-version').count(), Number(preview));
    if (preview) {
      // The fullest top bar: every button shown, a long title and a long version name.
      await page.evaluate(() => {
        for (const button of document.querySelectorAll('.header-actions > button, .header-actions > .menu-wrap > button')) button.hidden = false;
        document.querySelector('#videoTitle').textContent = 'A long video title '.repeat(30);
        Object.assign(document.querySelector('#libraryLabel'), {textContent:'A long version name', hidden:false});
      });
      await fits('Top bar');
    }
    await page.locator('#agentBtn').click();
    await page.waitForFunction(() => window.names);
    assert.deepEqual(await page.evaluate(() => window.names), preview ?
      ['video-review-preview','video_review_preview'] : ['video-review-web','video_review_web']);
    if (preview) {
      await page.goto('https://' + host + '/?demo');
      await page.getByRole('link', {name:'Leave demo'}).waitFor();
      await page.evaluate(() => { document.querySelector('#videoTitle').textContent = 'A long video title '.repeat(30); });
      await fits('Top bar of the demo');
    }
    await page.close();
  }
  console.log('Header fits and agent names stay separate.');
} finally {
  await browser.close();
}
