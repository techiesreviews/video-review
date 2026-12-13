import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const sha = '12345678' + 'a'.repeat(32);

test('preview has its own address, session namespace and assets', () => {
  const live = JSON.parse(read('wrangler.jsonc'));
  const preview = live.env?.preview;
  assert.equal(preview?.name, 'video-review-preview');
  assert.deepEqual(preview.routes, [{pattern:'preview-video.techies.tools', custom_domain:true}]);
  assert.deepEqual(preview.durable_objects.bindings, [{name:'SESSIONS', class_name:'ReviewSession'}]);
  assert.equal(preview.assets.directory, './.wrangler/preview-assets');
  assert.equal(live.assets.directory, './web');
  assert.equal(live.name, 'video-review');
  assert.deepEqual(live.routes, [{pattern:'video.techies.tools', custom_domain:true}]);
});

test('only the preview copy shows the commit in the header', async () => {
  const {previewPage} = await import('../scripts/preview.mjs');
  const html = read('web/index.html');
  assert.doesNotMatch(html, /Preview [0-9a-f]|noindex/);
  const page = previewPage(html, sha);
  assert.match(page, /<header>[\s\S]*Preview 12345678<\/small>[\s\S]*<\/header>/);
  assert.ok(page.includes('title="' + sha + '"'));
  assert.throws(() => previewPage(html, 'dev'));
  assert.throws(() => previewPage('<html></html>', sha));
});

test('check rejects stale versions (even the same short ID), indexing and failed responses', async () => {
  const {previewPage, verify} = await import('../scripts/preview.mjs');
  const page = previewPage(read('web/index.html'), sha);
  const headers = {'X-Robots-Tag':'noindex'};
  await verify(new Response(page, {headers}), sha);
  await assert.rejects(verify(new Response(page, {headers}), sha.slice(0, -1) + 'b'));
  await assert.rejects(verify(new Response(page.replace('Preview ', ''), {headers}), sha));
  await assert.rejects(verify(new Response(page), sha));
  await assert.rejects(verify(new Response(page, {headers, status:503}), sha));
});

test('only tested dev pushes can deploy, with both credentials and a version check', () => {
  const workflow = read('.github/workflows/checks.yml');
  const job = workflow.split('\n  preview:\n')[1];
  assert.ok(job, 'missing preview job');
  assert.match(job, /needs: unit/);
  assert.match(job, /if: github.event_name == 'push' && github.ref == 'refs\/heads\/dev'/);
  assert.match(job, /ref: \$\{\{ github.sha \}\}/);
  const deploy = job.indexOf('deploy --env preview');
  const guard = job.indexOf('git ls-remote --exit-code origin refs/heads/dev');
  assert.ok(guard > 0 && guard < deploy);
  assert.equal(job.match(/if: steps.tip.outputs.current == 'true'/g)?.length, 2);
  assert.ok(job.indexOf('node scripts/preview.mjs check "$GITHUB_SHA"') > deploy);
  for (const name of ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID']) {
    assert.ok(job.slice(0, deploy).includes('secrets.' + name));
  }
});
