/*
 * The standards check in the main process: run the project's ast-grep rules (bundled packs,
 * project rules, codeatlas/rules.yml) on file texts that are not on disk — a proposal's files as
 * they would be after Apply, or an AI session's files as they were before it — and keep only the
 * findings a change introduces (src/shared/verify.ts). Texts are written to a scratch folder,
 * never into the repository. Docs findings are left to the docs check, links and relations to the index.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { scanProject, type DocsMode } from './rules.js';
import { introduced } from '../shared/verify.js';
import type { Finding } from '../shared/types.js';

let runs = 0;

/** Rule findings (not docs) for some file texts, scanned in a scratch folder with the project's rules; paths stay repository-relative. */
export async function scanTexts(root: string, files: { path: string; text: string }[], opts?: { extraDirs?: string[]; docs?: DocsMode }): Promise<{ findings: Finding[]; errors: string[]; rules: number }> {
  if (!files.length) return { findings: [], errors: [], rules: 0 };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codeatlas-check-'));
  try {
    for (const f of files) {
      const abs = path.resolve(dir, f.path);
      if (!abs.startsWith(dir + path.sep)) continue; // repository-relative paths only
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, f.text);
    }
    const r = await scanProject(root, { extraDirs: opts && opts.extraDirs, docs: opts && opts.docs, target: dir, tag: `check-${process.pid}-${++runs}` });
    return { findings: r.findings.filter((x) => x.category !== 'docs'), errors: r.errors, rules: r.rules.length };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** The outcome of a standards check: the new findings, how many files and rules were checked, and scan errors. */
export interface StandardsResult { findings: Finding[]; files: number; rules: number; errors: string[] }

/** Check changed files: the findings their new text has that their old text (null: a new file) did not. Deleted files add nothing. */
export async function checkStandards(root: string, pairs: { file: string; before: string | null; after: string | null }[], opts?: { extraDirs?: string[]; docs?: DocsMode }): Promise<StandardsResult> {
  const changed = pairs.filter((p) => p.after != null && p.before !== p.after);
  if (!changed.length) return { findings: [], files: 0, rules: 0, errors: [] };
  const [a, b] = await Promise.all([
    scanTexts(root, changed.filter((p) => p.before != null).map((p) => ({ path: p.file, text: p.before! })), opts),
    scanTexts(root, changed.map((p) => ({ path: p.file, text: p.after! })), opts),
  ]);
  return { findings: introduced(a.findings, b.findings), files: changed.length, rules: b.rules, errors: [...new Set([...a.errors, ...b.errors])] };
}
