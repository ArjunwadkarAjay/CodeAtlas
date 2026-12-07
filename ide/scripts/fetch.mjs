/*
 * Fetch the pinned Code OSS source: a shallow clone of upstream.json's tag into
 * ide/.upstream, checked against the pinned commit. Nothing is committed.
 */
import * as fs from 'node:fs';
import { UP, PIN, run, log } from './lib.mjs';

/** Clone (or verify) the pinned upstream checkout. */
function fetchUpstream() {
  if (!fs.existsSync(`${UP}/.git`)) {
    log(`cloning ${PIN.repo} ${PIN.tag} into ${UP}`);
    run('git', ['clone', '--depth', '1', '--branch', PIN.tag, PIN.repo, UP]);
  }
  const head = run('git', ['-C', UP, 'rev-parse', 'HEAD'], { quiet: true }).trim();
  if (head !== PIN.commit) throw new Error(`ide/.upstream is at ${head}, expected ${PIN.tag} (${PIN.commit}). Delete ide/.upstream or run ide:upgrade.`);
  log(`upstream ${PIN.tag} at ${head.slice(0, 12)}`);
}

fetchUpstream();
