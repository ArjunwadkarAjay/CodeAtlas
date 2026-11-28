/*
 * What the commit history says: the shape commit messages follow (Conventional
 * Commits, a ticket prefix, "Area: summary", imperative mood), where fixes land
 * (churn of fix commits predicts defects: Nagappan & Ball, ICSE 2005) and how
 * often changes are reverted. Read-only: one `git log` without a shell.
 */
import { execFileSync } from 'child_process';
import type { Candidate } from '../../shared/discover.js';

/** One commit: subject and the files it touched. */
export interface CommitInfo { sha: string; subject: string; at: number; files: string[] }

/** The history summary discovery shows. */
export interface HistorySummary {
  commits: number;
  /** the dominant message shape, with its share */
  shape?: { name: string; share: number; pattern: string; example: string };
  fixes: number;
  reverts: number;
  /** files fix commits touch most */
  fixFiles: { file: string; fixes: number }[];
  /** messages that break the dominant shape (a few) */
  outliers: string[];
}

/** Message shapes, most specific first. */
export const SHAPES: { name: string; pattern: string; example: string }[] = [
  { name: 'Conventional Commits', pattern: '^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(\\([\\w.,/ -]+\\))?!?: \\S', example: 'fix(parser): handle empty input' },
  { name: 'Ticket prefix', pattern: '^\\[?[A-Z][A-Z0-9]+-\\d+\\]?[: ]', example: 'ABC-123 Handle empty input' },
  { name: 'Area: summary', pattern: '^[A-Z][\\w .+/&()-]{0,40}: \\S', example: 'Parser: handle empty input' },
  { name: 'Imperative subject', pattern: '^[A-Z][a-z]+(?<!ed|ing) \\S', example: 'Handle empty input in the parser' },
];
const FIX = /\b(fix(es|ed)?|bug|hotfix|patch|regression|revert(s|ed)?|crash|broken)\b/i;

/** Parse `git log --format=%x1e%H%x1f%s%x1f%at --name-only` output. */
export function parseCommits(out: string): CommitInfo[] {
  return out.split('\u001e').filter((x) => x.trim()).map((block) => {
    const [head, ...rest] = block.split('\n');
    const [sha, subject, at] = head.split('\u001f');
    return { sha, subject: subject || '', at: Number(at) || 0, files: rest.map((l) => l.trim()).filter(Boolean) };
  });
}

/** Read up to `limit` non-merge commits of the last `months` months (empty when there is no git or no history). */
export function readCommits(root: string, months = 12, limit = 2000): CommitInfo[] {
  try {
    const out = execFileSync('git', ['log', '--no-merges', `--since=${months}.months`, `-n${limit}`, '--format=%x1e%H%x1f%s%x1f%at', '--name-only'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 20000, stdio: ['ignore', 'pipe', 'ignore'] });
    return parseCommits(out);
  } catch { return []; }
}

/** Summarise commits: the dominant message shape (≥ 90 % of at least 20), fixes and reverts, files fixes touch most. */
export function summarizeCommits(commits: CommitInfo[]): HistorySummary {
  const fixesBy = new Map<string, number>();
  let fixes = 0, reverts = 0;
  for (const c of commits) {
    if (/^revert\b/i.test(c.subject)) reverts++;
    if (FIX.test(c.subject)) { fixes++; for (const f of c.files) fixesBy.set(f, (fixesBy.get(f) || 0) + 1); }
  }
  const res: HistorySummary = { commits: commits.length, fixes, reverts, outliers: [], fixFiles: [...fixesBy.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([file, n]) => ({ file, fixes: n })) };
  if (commits.length >= 20) {
    for (const s of SHAPES) {
      const re = new RegExp(s.pattern);
      const fit = commits.filter((c) => re.test(c.subject));
      const share = fit.length / commits.length;
      if (share >= 0.9) {
        res.shape = { name: s.name, share: Math.round(share * 1000) / 1000, pattern: s.pattern, example: s.example };
        res.outliers = commits.filter((c) => !re.test(c.subject)).slice(0, 5).map((c) => c.subject);
        break;
      }
    }
  }
  return res;
}

/** A commit-message convention candidate when one shape dominates. */
export function commitCandidates(h: HistorySummary, current?: string): Candidate[] {
  if (!h.shape || current === h.shape.pattern) return [];
  return [{
    id: `commit:${h.shape.name}`, source: 'commits', kind: 'commit',
    title: `Commit messages follow "${h.shape.name}"`,
    why: `${Math.round(h.shape.share * 100)} % of the last ${h.commits} commits do (e.g. "${h.shape.example}"). The commit box in Source control and \`codeatlas discover --check\` will warn when a message does not.`,
    evidence: { support: h.commits, confidence: h.shape.share, examples: h.outliers.map((s) => ({ file: 'git log', text: s })) },
    preview: { matches: h.outliers.length, files: 0, sample: h.outliers.map((s) => ({ file: 'commit', text: s })) },
    proposal: { commit: { pattern: h.shape.pattern, example: h.shape.example, name: h.shape.name } },
    severity: 'info', newCodeOnly: true, confidence: h.commits >= 100 ? 'high' : 'medium',
  }];
}

/** Fix-like commits with their diffs (subject, files, a trimmed unified diff), newest first, for the assistant to mine fix patterns. */
export function fixDiffs(root: string, limit = 15, maxChars = 2500, filter?: string): string {
  const fixes = readCommits(root, 24, 3000).filter((c) => FIX.test(c.subject) && !/^revert\b/i.test(c.subject) && (!filter || c.files.some((f) => f.includes(filter)) || c.subject.toLowerCase().includes(filter.toLowerCase()))).slice(0, Math.max(1, Math.min(40, limit)));
  if (!fixes.length) return 'No fix-like commits (subjects with fix, bug, hotfix, regression, crash, broken) in the last two years.';
  const out: string[] = [];
  for (const c of fixes) {
    let diff = '';
    try { diff = execFileSync('git', ['show', '--no-color', '--unified=2', '--format=', c.sha, '--', ...c.files.filter((f) => !/\.(md|lock|json|snap|svg|png)$/i.test(f)).slice(0, 8)], { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 10000, stdio: ['ignore', 'pipe', 'ignore'] }); } catch { diff = ''; }
    out.push(`## ${c.sha.slice(0, 8)} ${c.subject}\nfiles: ${c.files.slice(0, 10).join(', ')}\n\`\`\`diff\n${diff.length > maxChars ? diff.slice(0, maxChars) + '\n… (cut)' : diff}\n\`\`\``);
  }
  return out.join('\n\n');
}
