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

/** Per rule: findings fixed and dismissed. */
export interface RuleFeedback { fixed: number; dismissed: number }
/** A repository's feedback: per rule counts and the dismissed findings' fingerprints. */
export interface Feedback { rules: Record<string, RuleFeedback>; dismissed: string[] }

/** Above this share dismissed (with enough events), a rule is noisy. */
export const NOISY = 0.1;
/** Events needed before a noise rate is shown. */
export const MIN_EVENTS = 5;

/** The feedback file of a repository. */
function fileOf(stateDir: string, root: string): string {
  return path.join(stateDir, 'feedback', crypto.createHash('sha1').update(path.resolve(root)).digest('hex').slice(0, 16) + '.json');
}

/** A repository's feedback (empty when none). */
export function loadFeedback(stateDir: string, root: string): Feedback {
  try { const f = JSON.parse(fs.readFileSync(fileOf(stateDir, root), 'utf8')) as Feedback; return { rules: f.rules || {}, dismissed: Array.isArray(f.dismissed) ? f.dismissed : [] }; }
  catch { return { rules: {}, dismissed: [] }; }
}

/** A change: dismiss a finding (or take the dismissal back), or count findings fixed per rule. */
export interface FeedbackChange { dismiss?: { rule: string; fp: string }; undismiss?: { rule: string; fp: string }; fixed?: Record<string, number> }

/** Apply a change and save; returns the new feedback. */
export function recordFeedback(stateDir: string, root: string, c: FeedbackChange): Feedback {
  const fb = loadFeedback(stateDir, root);
  /** The counts of a rule (created on first use). */
  const rule = (id: string) => (fb.rules[id.replace(/@.*$/, '')] = fb.rules[id.replace(/@.*$/, '')] || { fixed: 0, dismissed: 0 });
  if (c.dismiss && c.dismiss.fp && !fb.dismissed.includes(c.dismiss.fp)) { fb.dismissed.push(c.dismiss.fp); rule(c.dismiss.rule).dismissed++; }
  if (c.undismiss && fb.dismissed.includes(c.undismiss.fp)) { fb.dismissed = fb.dismissed.filter((x) => x !== c.undismiss!.fp); const r = rule(c.undismiss.rule); r.dismissed = Math.max(0, r.dismissed - 1); }
  for (const [id, n] of Object.entries(c.fixed || {})) if (n > 0) rule(id).fixed += Math.min(10000, Math.round(n));
  const f = fileOf(stateDir, root);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(fb));
  return fb;
}

/** The share of a rule's acted-on findings that were dismissed, or null with too few events. */
export function noiseRate(r: RuleFeedback | undefined): number | null {
  if (!r) return null;
  const n = r.fixed + r.dismissed;
  return n >= MIN_EVENTS ? r.dismissed / n : null;
}
