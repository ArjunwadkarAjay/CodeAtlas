/*
 * Rules the assistant writes for Discover: from rules the docs state but
 * nothing checks, from fixes that repeat in the commit history (Getafix /
 * Revisar / SemOpt: the removed code is the bad example, the added code the
 * good one), and best practices of the stack. Each one is checked before it is
 * shown — it parses, flags its own bad example and not its good one, runs on
 * the repository, and does not flag so much that it is noise (Sadowski et al.:
 * developers drop tools whose warnings they do not act on).
 */
import * as fs from 'fs';
import * as path from 'path';
import YAML from 'yaml';
import type { Candidate } from '../../shared/discover.js';
import * as ruleset from '../ruleset.js';
import { validateQuery } from '../query.js';

/** One rule as the assistant submits it. */
export interface SubmittedRule {
  yaml: string;
  /** one or two sentences: why this rule fits the codebase */
  why: string;
  /** where it comes from: the docs, the commit history, the stack's best practices */
  source: 'docs' | 'commits' | 'stack';
  cites?: { file: string; line?: number; text: string }[];
  /** ask for new code only (existing matches are not flagged) */
  newCodeOnly?: boolean;
}

/** The result of checking one submitted rule. */
export type RuleCheck = { ok: true; id: string; matches: number; files: number } | { ok: false; id?: string; error: string };

/** Above this many matches (and this share of the repository's files), a rule that is not "new code only" is noise. */
const NOISY_MATCHES = 50, NOISY_SHARE = 0.05;

/** Check a submitted rule: valid YAML with examples, passes them, runs on the repository, not noise. */
export async function checkSubmitted(root: string, r: SubmittedRule, fileCount: number): Promise<RuleCheck> {
  let id: string;
  try { id = ruleset.checkRuleYaml(r.yaml); } catch (e) { return { ok: false, error: (e as Error).message }; }
  const doc = YAML.parse(r.yaml) as { examples?: { bad?: string; good?: string } };
  if (!doc.examples || !doc.examples.bad || !doc.examples.good) return { ok: false, id, error: 'It needs examples.bad (code it flags) and examples.good (similar code it does not flag).' };
  const own = ruleset.selfTest(r.yaml);
  if (own.length) return { ok: false, id, error: own.join(' ') };
  const check = await validateQuery(root, { kind: 'rule', rule: r.yaml, explanation: r.why || 'discovered rule' });
  if (!check.ok) return { ok: false, id, error: `It does not run on the repository: ${check.error}` };
  if (!r.newCodeOnly && check.matches > NOISY_MATCHES && check.files > NOISY_SHARE * Math.max(1, fileCount)) {
    return { ok: false, id, error: `It flags ${check.matches} places in ${check.files} files — too many to act on. Narrow it, or submit it with newCodeOnly: true if it should only apply to new code.` };
  }
  return { ok: true, id, matches: check.matches, files: check.files };
}

/** Where accepted rules are kept for the app to read. */
export const RULES_OUT = 'rules.json';

/** Append accepted rules to the output folder's rules.json (later submissions with the same id replace earlier ones). */
export function saveAccepted(outDir: string, accepted: (SubmittedRule & { id: string; matches: number; files: number })[]): void {
  const file = path.join(outDir, RULES_OUT);
  let all: (SubmittedRule & { id: string; matches: number; files: number })[] = [];
  try { all = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { all = []; }
  for (const a of accepted) { all = all.filter((x) => x.id !== a.id); all.push(a); }
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(all, null, 2));
}

/** The accepted rules of an assistant run as Discover candidates. */
export function aiCandidates(outDir: string): Candidate[] {
  let all: (SubmittedRule & { id: string; matches: number; files: number })[] = [];
  try { all = JSON.parse(fs.readFileSync(path.join(outDir, RULES_OUT), 'utf8')); } catch { return []; }
  return all.map((r) => {
    const doc = YAML.parse(r.yaml) as { message?: string; severity?: string };
    const sev = (['error', 'warning', 'info', 'hint'].includes(String(doc.severity)) ? doc.severity : 'warning') as Candidate['severity'];
    return {
      id: `ai:${r.id}`, source: 'ai' as const, kind: 'rule' as const,
      title: String(doc.message || r.id).replace(/\$[A-Z_]+/g, '…').slice(0, 120),
      why: `${r.why} (${r.source === 'docs' ? 'from your docs' : r.source === 'commits' ? 'from fixes in your history' : 'a best practice for your stack'})`,
      cites: r.cites, evidence: {},
      preview: { matches: r.matches, files: r.files, sample: [] },
      proposal: { ruleYaml: r.yaml, ruleId: r.id },
      severity: sev, newCodeOnly: !!r.newCodeOnly, confidence: 'medium' as const,
    };
  });
}
