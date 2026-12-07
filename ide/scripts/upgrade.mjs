/*
 * Move Code Atlas to a new Code OSS release: clone the tag into a scratch
 * checkout, re-apply the overlay and every patch there, and report which
 * patches no longer apply. Writes nothing to ide/ unless --write is given, then
 * it updates upstream.json (tag and commit).
 *
 * Usage: node ide/scripts/upgrade.mjs <tag> [--write]
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { IDE, PIN, run, log } from './lib.mjs';
import { patchFiles, overlayProduct } from './prepare.mjs';

/** Try the patches on a scratch checkout of `tag`; returns the result per patch. */
function tryTag(tag) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codeatlas-upgrade-'));
  run('git', ['clone', '--depth', '1', '--branch', tag, PIN.repo, dir], { quiet: true });
  const commit = run('git', ['-C', dir, 'rev-parse', 'HEAD'], { quiet: true }).trim();
  const product = JSON.parse(fs.readFileSync(path.join(dir, 'product.json'), 'utf8'));
  overlayProduct(product, JSON.parse(fs.readFileSync(path.join(IDE, 'product.overlay.json'), 'utf8')));
  const results = patchFiles().map((p) => {
    try { run('git', ['-C', dir, 'apply', '--check', '--3way', p], { quiet: true }); return { patch: path.basename(p), ok: true }; } catch (e) { return { patch: path.basename(p), ok: false, error: String(e.message).split('\n').slice(1, 4).join(' ') }; }
  });
  fs.rmSync(dir, { recursive: true, force: true });
  return { tag, commit, results };
}

/** Report, and with --write record the new pin when every patch applies. */
function main() {
  const tag = process.argv[2];
  if (!tag) throw new Error('Usage: node ide/scripts/upgrade.mjs <tag> [--write]');
  const r = tryTag(tag);
  for (const p of r.results) log(`${p.ok ? 'ok  ' : 'FAIL'} ${p.patch}${p.ok ? '' : ` — ${p.error}`}`);
  const ok = r.results.every((p) => p.ok);
  if (ok && process.argv.includes('--write')) {
    fs.writeFileSync(path.join(IDE, 'upstream.json'), JSON.stringify({ ...PIN, tag: r.tag, commit: r.commit }, null, 2) + '\n');
    log(`upstream.json now pins ${r.tag} (${r.commit.slice(0, 12)}); run ide:fetch (after deleting ide/.upstream) and ide:prepare`);
  }
  if (!ok) { log('fix the failing patches against the new tag before upgrading'); process.exit(1); }
}

main();
