/*
 * Edit snapshots of an AI session: the content of a file before the agent first
 * changed it, so the app can show a diff and revert. One JSON file per path in
 * <session>/snapshots, written once (the first "before" wins).
 */
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';

/** Store a file's "before" state once. `before` given = known content (null: did not exist); else read it now. */
export function snapshotFile(root: string, outDir: string, file: string, before?: { existed: boolean; content: string | null }): void {
  const abs = path.resolve(root, file);
  if (abs !== root && !abs.startsWith(path.resolve(root) + path.sep)) return;
  const rel = path.relative(root, abs).split(path.sep).join('/');
  const dir = path.join(outDir, 'snapshots');
  const meta = path.join(dir, crypto.createHash('sha1').update(rel).digest('hex').slice(0, 16) + '.json');
  if (fs.existsSync(meta)) return;
  fs.mkdirSync(dir, { recursive: true });
  const state = before || (fs.existsSync(abs) ? { existed: true, content: fs.readFileSync(abs, 'utf8') } : { existed: false, content: null });
  fs.writeFileSync(meta, JSON.stringify({ file: rel, existed: state.existed, content: state.content }));
}
