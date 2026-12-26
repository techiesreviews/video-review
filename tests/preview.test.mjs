import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {delimiter, join} from 'node:path';
import {fileURLToPath} from 'node:url';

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

test('a build refuses another commit than the pushed one, and still runs when started by hand', async () => {
  const {wrongCheckout} = await import('../scripts/preview.mjs');
  assert.equal(wrongCheckout(sha, 'b'.repeat(40)), true);
  for (const pushed of [sha, undefined, '', 'dev', 'HEAD']) assert.equal(wrongCheckout(sha, pushed), false);
});

test('GitHub only tests and holds no Cloudflare secrets', () => {
  assert.doesNotMatch(read('.github/workflows/checks.yml'), /wrangler|\$\{\{\s*secrets/);
});

// Runs the real script with stand-ins for git, npx and node, and returns its exit code, output and the calls it made.
function publish({tips}) {
  const dir = mkdtempSync(join(tmpdir(), 'publish-preview-'));
  try {
    const log = join(dir, 'calls');
    const put = (name, body) => writeFileSync(join(dir, name), '#!/usr/bin/env bash\n' + body, {mode:0o755});
    writeFileSync(log, '');
    writeFileSync(join(dir, 'tips'), tips.map(tip => tip + '\n').join(''));
    put('git', `if [[ $1 == rev-parse ]]; then echo ${sha}; exit; fi
tip=$(head -n 1 "${dir}/tips"); sed -i 1d "${dir}/tips"
if [[ $tip == fail ]]; then exit 2; fi
printf '%s\\trefs/heads/dev\\n' "$tip"\n`);
    put('npx', `echo "npx $*" >> "${log}"\n`);
    put('node', `echo "node $*" >> "${log}"\n`);
    const script = fileURLToPath(new URL('../scripts/publish-preview.sh', import.meta.url));
    const run = spawnSync('bash', [script], {encoding:'utf8', env:{...process.env, PATH:dir + delimiter + process.env.PATH}});
    return {status:run.status, output:run.stdout, calls:readFileSync(log, 'utf8')};
  } finally {
    rmSync(dir, {recursive:true, force:true});
  }
}
const newer = 'b'.repeat(40);
const posix = {skip:process.platform === 'win32' && 'the stand-ins need Linux'};

test('publishing deploys the newest dev commit and then checks the page', posix, () => {
  const run = publish({tips:[sha, sha]});
  assert.equal(run.status, 0);
  assert.match(run.calls, new RegExp(`deploy --env preview --message ${sha}\\nnode scripts/preview.mjs check ${sha}\\n$`));
  assert.doesNotMatch(run.output, /WARNING/);
});

test('publishing stops when dev has a newer commit or cannot be read', posix, () => {
  const old = publish({tips:[newer]});
  assert.equal(old.status, 0);
  assert.match(old.output, /Preview unchanged/);
  assert.doesNotMatch(old.calls, /deploy/);
  const unknown = publish({tips:['fail']});
  assert.notEqual(unknown.status, 0);
  assert.doesNotMatch(unknown.calls, /deploy/);
});

test('publishing warns when dev moves during the publish', posix, () => {
  const run = publish({tips:[sha, newer]});
  assert.equal(run.status, 0);
  assert.match(run.output, /WARNING: dev moved/);
});
