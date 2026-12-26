import {execFileSync} from 'node:child_process';
import {copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

const address = 'https://preview-video.techies.tools/';
const assets = '.wrangler/preview-assets';

function label(sha) {
  if (!/^[0-9a-f]{40}$/.test(sha)) throw Error('Expected the full Git commit ID');
  return `<small class="preview-version" title="${sha}">Preview ${sha.slice(0, 8)}</small>`;
}

export function previewPage(html, sha) {
  const slot = '<div class="menu-wrap library-wrap">';
  if (!html.includes(slot)) throw Error('Missing preview label position in the header');
  return html.replace(slot, slot + label(sha));
}

// Cloudflare names the pushed commit. A build started by hand for a branch has no full commit ID to compare.
export function wrongCheckout(sha, pushed = '') {
  return /^[0-9a-f]{40}$/.test(pushed) && pushed !== sha;
}

// Wrangler runs this only for --env preview. Keep local files out of the upload.
function build() {
  const git = (...args) => execFileSync('git', args, {encoding:'utf8'});
  const sha = git('rev-parse', 'HEAD').trim();
  if (wrongCheckout(sha, process.env.WORKERS_CI_COMMIT_SHA)) throw Error('Wrong checkout');
  git('diff', '--exit-code', '--quiet', 'HEAD', '--', 'web', 'cloud', 'wrangler.jsonc', 'scripts/preview.mjs');
  rmSync(assets, {recursive:true, force:true});
  for (const file of git('ls-files', '-z', 'web/').split('\0').filter(Boolean)) {
    const target = join(assets, file.slice('web/'.length));
    mkdirSync(dirname(target), {recursive:true});
    copyFileSync(file, target);
  }
  const index = join(assets, 'index.html');
  writeFileSync(index, previewPage(readFileSync(index, 'utf8'), sha));
  writeFileSync(join(assets, '_headers'), '/*\n  X-Robots-Tag: noindex\n');
  console.log(`Built preview ${sha}`);
}

export async function verify(response, sha) {
  if (response.status !== 200) throw Error(`Preview returned HTTP ${response.status}`);
  if (response.headers.get('X-Robots-Tag') !== 'noindex') throw Error('Missing preview noindex header');
  if (!(await response.text()).includes(label(sha))) throw Error(`Preview is not serving ${sha}`);
}

async function check(sha) {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(address, {redirect:'error', cache:'no-store', signal:AbortSignal.timeout(10000)});
      await verify(response, sha);
      console.log(`${address} serves preview ${sha} with noindex`);
      return;
    } catch (error) {
      if (attempt === 12) throw error;
      console.log(error.message);
      await delay(5000);
    }
  }
}

if (import.meta.main) {
  if (process.argv[2] === 'build') build();
  else if (process.argv[2] === 'check') await check(process.argv[3]);
  else throw Error('Usage: node scripts/preview.mjs build | check COMMIT');
}
