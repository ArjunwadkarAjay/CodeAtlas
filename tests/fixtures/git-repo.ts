/*
 * A throwaway git repository for tests of git-backed features (remote tasks, worktrees, patches): one commit with
 * src/a.ts, in the system temp folder.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFileSync } from 'child_process';

/** A temporary git repository with one commit (src/a.ts). */
export function tempRepo(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'git-repo-'));
  /** Run git in the repository. */
  const g = (...a: string[]) => execFileSync('git', a, { cwd: dir, stdio: 'ignore' });
  g('init', '-q'); g('config', 'user.email', 't@example.com'); g('config', 'user.name', 'T'); g('config', 'commit.gpgsign', 'false');
  fs.mkdirSync(path.join(dir, 'src'));
  fs.writeFileSync(path.join(dir, 'src', 'a.ts'), 'export const a = 1;\n');
  g('add', '-A'); g('commit', '-qm', 'init');
  return dir;
}
