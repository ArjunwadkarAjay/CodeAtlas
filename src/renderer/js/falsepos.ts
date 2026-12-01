/*
 * Code Atlas renderer — false positives: findings a rule got wrong.
 *
 * Marking one (Findings list, Inspector, or a button the assistant's answer offers) hides it, keeps the code it
 * flagged and the reason in user data (never in the repository), and counts it against the rule. The Rules tab lists
 * a rule's false positives and offers "Improve the rule with AI", which turns them into the rule's good examples.
 */
import { toast, askText, errText } from './util.js';
import { state, actions } from './context.js';
import type { Finding } from '../../shared/types.js';
import type { FalsePositiveIpc, RuleEntryIpc } from '../../shared/ipc.js';

let list: FalsePositiveIpc[] = [];
let loadedFor = '';

/** Hooks set by the AI module: improve a rule from its false positives. */
export const hooks: { improve?: (rule: RuleEntryIpc, fps: FalsePositiveIpc[]) => void } = {};

/** The false positives of the open repository (all, or of one rule). */
export function of(rule?: string): FalsePositiveIpc[] { return rule ? list.filter((x) => x.rule === rule.replace(/@.*$/, '')) : list; }

/** Is this finding marked as a false positive? */
export const isFalsePositive = (f: Finding): boolean => !!f.fp && list.some((x) => x.fp === f.fp);

/** Load (or reload) the feedback of the open repository: hidden fingerprints and false positives. */
export async function refresh(): Promise<void> {
  if (!state.root) { list = []; return; }
  const root = state.root;
  const fb = await window.atlas.findingFeedback(root);
  if (state.root !== root) return;
  list = fb.falsePositives || [];
  loadedFor = root;
  state.filters.dismissed = new Set(fb.dismissed);
}

/** Make sure the list belongs to the open repository. */
export async function ensure(): Promise<void> { if (loadedFor !== state.root) await refresh().catch(() => undefined); }

/** Mark a finding as a false positive (asks why, optional), hide it and count it against its rule. */
export async function mark(f: Finding, reason?: string): Promise<boolean> {
  if (!state.root || !f.fp) { toast('This finding cannot be marked (no fingerprint)', 'error'); return false; }
  const why = reason ?? await askText('False positive: why is the code right here?', { label: 'Reason (optional) — it helps improve the rule', placeholder: 'e.g. the value is checked two lines above', ok: 'Mark as false positive' });
  if (why === null) return false;
  try {
    const fb = await window.atlas.findingFeedback(state.root, { falsePositive: { rule: f.rule, fp: f.fp, file: f.file, line: f.line, reason: why } });
    list = fb.falsePositives || [];
    loadedFor = state.root;
    state.filters.dismissed = new Set(fb.dismissed);
    toast(`Marked as a false positive of ${f.rule.replace(/@.*$/, '')} — hidden, and listed under the rule to improve it`);
    actions.renderLevel(true);
    return true;
  } catch (e) { toast(errText(e), 'error'); return false; }
}

/** Take a false positive back: the finding shows again and no longer counts against the rule. */
export async function unmark(x: { rule: string; fp: string }): Promise<void> {
  if (!state.root) return;
  try {
    const fb = await window.atlas.findingFeedback(state.root, { undismiss: { rule: x.rule, fp: x.fp } });
    list = fb.falsePositives || [];
    state.filters.dismissed = new Set(fb.dismissed);
    actions.renderLevel(true);
  } catch (e) { toast(errText(e), 'error'); }
}

/**
 * The false positives an assistant answer names: lines "FALSE POSITIVE: <file>:<line> — <why>" matched to the open
 * findings (same file and line, not hidden yet).
 */
export function inAnswer(text: string): { finding: Finding; reason: string }[] {
  const out: { finding: Finding; reason: string }[] = [];
  const all = (state.base && state.base.findings) || [];
  for (const m of text.matchAll(/FALSE POSITIVE:\s*`?([^\s:`]+):(\d+)`?\s*(?:[—–-]+\s*)?(.*)/gi)) {
    const file = m[1].replace(/^\.\//, ''), line = Number(m[2]);
    const f = all.find((x) => x.file === file && x.line === line && x.fp && !state.filters.dismissed.has(x.fp))
      || all.find((x) => x.file.endsWith(file) && Math.abs(x.line - line) <= 1 && x.fp && !state.filters.dismissed.has(x.fp));
    if (f && !out.some((o) => o.finding === f)) out.push({ finding: f, reason: (m[3] || '').trim().slice(0, 300) });
  }
  return out;
}
