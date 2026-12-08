/*
 * How useful each rule is in a repository, from what the developer does with
 * its findings: fixed (the finding went away after an edit) or dismissed as
 * "Not useful". The share dismissed is the rule's effective false-positive
 * rate (Sadowski et al., "Lessons from building static analysis tools at
 * Google", CACM 2018: developers drop tools when it is high; Tricorder kept it
 * under about 10 %). Kept in user data, never in the repository.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';

/** Per rule: findings fixed and dismissed (false positives are dismissed too, and also counted on their own). */
export interface RuleFeedback { fixed: number; dismissed: number; falsePositive?: number }
/** A finding marked as a false positive: where, the code it flagged and why it is wrong (for improving the rule). */
export interface FalsePositive { rule: string; fp: string; file: string; line: number; code: string; reason: string; at: string }
/** A repository's feedback: per rule counts, the dismissed findings' fingerprints and the false positives. */
export interface Feedback { rules: Record<string, RuleFeedback>; dismissed: string[]; falsePositives: FalsePositive[] }

/** Above this share dismissed (with enough events), a rule is noisy. */
export const NOISY = 0.1;
/** Events needed before a noise rate is shown. */
export const MIN_EVENTS = 5;

/** The feedback file of a repository. */
function fileOf(stateDir: string, root: string): string {
  return path.join(stateDir, 'feedback', crypto.createHash('sha1').update(path.resolve(root)).digest('hex').slice(0, 16) + '.json');
}

/** A repository's feedback (empty when none). Includes the false positives. */
export function loadFeedback(stateDir: string, root: string): Feedback {
  try { const f = JSON.parse(fs.readFileSync(fileOf(stateDir, root), 'utf8')) as Feedback; return { rules: f.rules || {}, dismissed: Array.isArray(f.dismissed) ? f.dismissed : [], falsePositives: Array.isArray(f.falsePositives) ? f.falsePositives : [] }; }
  catch { return { rules: {}, dismissed: [], falsePositives: [] }; }
}

/** A change: dismiss a finding (or take the dismissal back), mark one a false positive, or count findings fixed per rule. */
export interface FeedbackChange { dismiss?: { rule: string; fp: string }; undismiss?: { rule: string; fp: string }; falsePositive?: Omit<FalsePositive, 'at'>; fixed?: Record<string, number> }

/** Apply a change and save; returns the new feedback. A false positive is dismissed, kept with its code and reason and counted on its own; taking it back removes it. */
export function recordFeedback(stateDir: string, root: string, c: FeedbackChange): Feedback {
  const fb = loadFeedback(stateDir, root);
  /** The counts of a rule (created on first use). */
  const rule = (id: string) => (fb.rules[id.replace(/@.*$/, '')] = fb.rules[id.replace(/@.*$/, '')] || { fixed: 0, dismissed: 0 });
  if (c.dismiss && c.dismiss.fp && !fb.dismissed.includes(c.dismiss.fp)) { fb.dismissed.push(c.dismiss.fp); rule(c.dismiss.rule).dismissed++; }
  if (c.falsePositive && c.falsePositive.fp) {
    const x = c.falsePositive;
    if (!fb.dismissed.includes(x.fp)) { fb.dismissed.push(x.fp); rule(x.rule).dismissed++; }
    if (!fb.falsePositives.some((y) => y.fp === x.fp)) {
      fb.falsePositives.push({ rule: x.rule.replace(/@.*$/, ''), fp: x.fp, file: x.file, line: x.line, code: x.code.slice(0, 2000), reason: x.reason.slice(0, 500), at: new Date().toISOString() });
      const r = rule(x.rule); r.falsePositive = (r.falsePositive || 0) + 1;
    }
  }
  if (c.undismiss && fb.dismissed.includes(c.undismiss.fp)) {
    fb.dismissed = fb.dismissed.filter((x) => x !== c.undismiss!.fp); const r = rule(c.undismiss.rule); r.dismissed = Math.max(0, r.dismissed - 1);
    if (fb.falsePositives.some((y) => y.fp === c.undismiss!.fp)) { fb.falsePositives = fb.falsePositives.filter((y) => y.fp !== c.undismiss!.fp); r.falsePositive = Math.max(0, (r.falsePositive || 0) - 1); }
  }
  for (const [id, n] of Object.entries(c.fixed || {})) if (n > 0) rule(id).fixed += Math.min(10000, Math.round(n));
  const f = fileOf(stateDir, root);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(fb));
  return fb;
}

/** Several repositories' feedback as one (a workspace): per-rule counts added, dismissed findings and false positives joined. */
export function mergeFeedback(list: Feedback[]): Feedback {
  const out: Feedback = { rules: {}, dismissed: [], falsePositives: [] };
  for (const fb of list) {
    for (const [id, r] of Object.entries(fb.rules)) {
      const o = (out.rules[id] = out.rules[id] || { fixed: 0, dismissed: 0 });
      o.fixed += r.fixed; o.dismissed += r.dismissed;
      if (r.falsePositive) o.falsePositive = (o.falsePositive || 0) + r.falsePositive;
    }
    for (const d of fb.dismissed) if (!out.dismissed.includes(d)) out.dismissed.push(d);
    out.falsePositives.push(...fb.falsePositives);
  }
  return out;
}

/** The share of a rule's acted-on findings that were dismissed, or null with too few events. */
export function noiseRate(r: RuleFeedback | undefined): number | null {
  if (!r) return null;
  const n = r.fixed + r.dismissed;
  return n >= MIN_EVENTS ? r.dismissed / n : null;
}
