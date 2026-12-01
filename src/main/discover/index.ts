/*
 * Discover rules and health limits for a repository: runs every source on the
 * stored index (no re-parse), hides what the developer skipped before, and
 * applies what they adopt. Writing happens only in `adopt` (an explicit user
 * action) and only to codeatlas/design.yml and codeatlas/rules/.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import YAML from 'yaml';
import { calibrate, type Candidate, type DiscoveryResult } from '../../shared/discover.js';
import { DEFAULT_THRESHOLDS, type Thresholds } from '../../shared/design.js';
import type { CodeAtlasIndex } from '../../shared/types.js';
import { detectStack } from './stack.js';
import { mineConventions } from './conventions.js';
import { collectStatements, statementCandidates } from './statements.js';
import { readCommits, summarizeCommits, commitCandidates } from './commits.js';
import { standardsCandidates, packRules } from './standards.js';
import * as ruleset from '../ruleset.js';
import { loadDesignConfig, readDesignFile, writeDesignConfig, DESIGN_FILE } from '../design.js';

/** Options of a run: where skipped ids are remembered (user data, never the repository); `noHistory` skips git. */
export interface DiscoverOptions { stateDir: string; noHistory?: boolean }

/** The last result per repository (adopt applies candidates from it, so AI candidates need not be recomputed). */
const last = new Map<string, DiscoveryResult>();
/** Rules the assistant wrote for a repository in this session (kept until the next assistant run). */
const fromAi = new Map<string, Candidate[]>();

/** Keep the assistant's rules for a repository; they join every later run. */
export function setAiCandidates(root: string, cands: Candidate[]): void { fromAi.set(path.resolve(root), cands); }

/** The file holding the ids a repository's developer skipped. */
function skipFile(stateDir: string, root: string): string {
  return path.join(stateDir, 'discover', crypto.createHash('sha1').update(path.resolve(root)).digest('hex').slice(0, 16) + '.json');
}

/** Ids skipped before for this repository. */
export function skippedIds(stateDir: string, root: string): Set<string> {
  try { return new Set((JSON.parse(fs.readFileSync(skipFile(stateDir, root), 'utf8')) as { skipped?: string[] }).skipped || []); } catch { return new Set(); }
}

/** Remember skipped ids (or forget them all with `reset`). */
export function skip(stateDir: string, root: string, ids: string[], reset = false): number {
  const set = reset ? new Set<string>() : skippedIds(stateDir, root);
  for (const id of ids) set.add(String(id));
  const f = skipFile(stateDir, root);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify({ root: path.resolve(root), skipped: [...set] }, null, 2));
  return set.size;
}

/** Run discovery on a repository's index. `extra` adds candidates from other sources (AI) before skips are applied. Adds the conventions mined from the code (not the ones already written as project rules). Adds rules the docs and the wiki state, and the commit-message convention. Includes the rules the assistant wrote this session. */
export function discover(root: string, index: CodeAtlasIndex, o: DiscoverOptions, extra: Candidate[] = []): DiscoveryResult {
  const cfg = loadDesignConfig(root);
  const current: Thresholds = { ...DEFAULT_THRESHOLDS, ...cfg.thresholds };
  const stack = detectStack(root, index);
  const { limits, candidates } = calibrate(index, current);
  const react = stack.frameworks.some((f) => /React|Next/.test(f.name)) || index.nodes.some((n) => n.kind === 'component');
  const projectRules = new Set(ruleset.listRules(root).filter((x) => x.origin === 'project').map((x) => x.id));
  // a convention already written down as a project rule is not suggested again
  const conventions = mineConventions(index, { react, hasLayers: (cfg.layers || []).length > 0 }).filter((c) => !(c.proposal.ruleId && projectRules.has(c.proposal.ruleId)));
  const notes: string[] = [];
  if (cfg.errors && cfg.errors.length) notes.push(`${DESIGN_FILE} has problems (${cfg.errors[0]}); limits were calibrated against the defaults where it is unclear.`);
  // what the docs and the wiki state
  const st = collectStatements(root, index);
  const docs = { files: st.files, wikiPages: st.wikiPages, statements: st.statements.length, requirements: st.statements.filter((x) => x.id && /^[A-Z]/.test(x.id)).length };
  const stated = statementCandidates(index, st.statements, cfg);
  if (!st.wikiPages) notes.push('No docs wiki: generate one (Docs ▸ Docs wiki) to add the conventions it describes.');
  // what the commit history says
  const commits = o.noHistory ? [] : readCommits(root);
  const hist = summarizeCommits(commits);
  if (!commits.length && !o.noHistory) notes.push('No git history found: commit conventions and fix hot spots are skipped.');
  const ruleCfg = ruleset.loadRuleConfig(root);
  const fromCommits = commitCandidates(hist, ruleCfg.commitMessage && ruleCfg.commitMessage.pattern);
  const ai = (fromAi.get(path.resolve(root)) || []).filter((c) => !(c.proposal.ruleId && projectRules.has(c.proposal.ruleId)));
  const all = [...ai, ...stated, ...conventions, ...candidates, ...fromCommits, ...extra];
  const skipped = skippedIds(o.stateDir, root);
  const shown = all.filter((c) => !skipped.has(c.id));
  const history = commits.length ? { commits: hist.commits, shape: hist.shape && { name: hist.shape.name, share: hist.shape.share }, fixes: hist.fixes, reverts: hist.reverts, fixFiles: hist.fixFiles } : undefined;
  const res: DiscoveryResult = { stack, limits, candidates: shown, skipped: all.length - shown.length, notes, docs, history };
  last.set(path.resolve(root), { ...res, candidates: all });
  return res;
}

/** Run discovery including the standards packs (each previewed with a scan of the repository). */
export async function discoverAll(root: string, index: CodeAtlasIndex, o: DiscoverOptions): Promise<DiscoveryResult> {
  const packs = await standardsCandidates(root, index, detectStack(root, index));
  return discover(root, index, o, packs);
}

/** The candidates of the last run (all, including skipped). */
export function lastCandidates(root: string): Candidate[] {
  return (last.get(path.resolve(root)) || { candidates: [] as Candidate[] }).candidates;
}

/** design.yml text with these limits set (comments and other keys kept); `targets` and `reasons` are written next to them. */
export function withLimits(text: string | null, items: { key: keyof Thresholds; value: number; target?: number; reason: string }[]): string {
  const doc = text && text.trim() ? YAML.parseDocument(text) : YAML.parseDocument('# Code Atlas design rules for this project (codeatlas/design.yml).\n# Limits below were adopted from Discover (calibrated on this codebase).\n');
  if (!doc.contents || !YAML.isMap(doc.contents)) doc.contents = doc.createNode({}) as never;
  for (const it of items) {
    doc.setIn(['thresholds', it.key], it.value);
    doc.setIn(['reasons', it.key], it.reason);
    if (it.target != null) doc.setIn(['targets', it.key], it.target);
    else if (doc.hasIn(['targets', it.key])) doc.deleteIn(['targets', it.key]);
  }
  return doc.toString();
}

/** design.yml text with layers set from a `layers:` YAML snippet (comments and other keys kept). */
export function withLayers(text: string | null, design: string): string {
  const doc = text && text.trim() ? YAML.parseDocument(text) : YAML.parseDocument('# Code Atlas design rules for this project (codeatlas/design.yml).\n# Layers below were adopted from Discover (the direction the code already follows).\n');
  if (!doc.contents || !YAML.isMap(doc.contents)) doc.contents = doc.createNode({}) as never;
  const part = YAML.parse(design) as { layers?: unknown; allow?: unknown };
  if (part.layers) doc.set('layers', doc.createNode(part.layers));
  if (part.allow) doc.set('allow', doc.createNode(part.allow));
  return doc.toString();
}

/** design.yml text with `forbid:` entries added from snippets (duplicates skipped; comments and other keys kept). */
export function withForbid(text: string | null, designs: string[]): string {
  const doc = text && text.trim() ? YAML.parseDocument(text) : YAML.parseDocument('# Code Atlas design rules for this project (codeatlas/design.yml).\n');
  if (!doc.contents || !YAML.isMap(doc.contents)) doc.contents = doc.createNode({}) as never;
  const have = ((doc.toJS() as { forbid?: { from: string[]; to: string[] }[] }).forbid || []).map((f) => `${f.from}>${f.to}`);
  for (const d of designs) for (const f of (YAML.parse(d) as { forbid?: { from: string[]; to: string[]; reason?: string }[] }).forbid || []) {
    if (have.includes(`${f.from}>${f.to}`)) continue;
    have.push(`${f.from}>${f.to}`);
    if (!doc.has('forbid')) doc.set('forbid', doc.createNode([]));
    (doc.get('forbid') as YAML.YAMLSeq).add(doc.createNode(f));
  }
  return doc.toString();
}

/** A rule's YAML with another severity. */
const withSeverity = (yaml: string, sev?: string) => (sev && /^(error|warning|info|hint)$/.test(sev) ? yaml.replace(/^severity:.*$/m, `severity: ${sev}`) : yaml);

/** What adopting wrote: relative paths and a summary; `baseline` lists the rule ids whose current findings should be baselined (adopted for new code only). */
export interface AdoptResult { written: string[]; adopted: string[]; missing: string[]; baseline: string[] }

/** The rules a limit tunes (for its baseline). */
const LIMIT_RULES: Record<string, string> = { cyclomatic: 'health-complexity', cognitive: 'health-cognitive', crap: 'health-crap', maintainability: 'health-maintainability', functionLines: 'design-long-function', params: 'design-many-params', classMembers: 'design-large-class', fileSymbols: 'design-large-file', fanOut: 'design-high-fan-out' };

/**
 * Adopt candidates of the last run by id (explicit user action). Limits go into design.yml
 * (thresholds, reasons, targets). Severity and new-code-only choices can be overridden per id.
 * Rules go to codeatlas/rules/ (self-tested, with the chosen severity); layers into design.yml.
 * Forbidden dependencies into design.yml; the commit convention into rules.yml.
 * Standards packs are turned on in rules.yml (enable).
 * Returns the rules to baseline for suggestions adopted for new code only.
 */
export function adopt(root: string, ids: string[], choices: Record<string, { severity?: string; newCodeOnly?: boolean }> = {}): AdoptResult {
  const pool = new Map(lastCandidates(root).map((c) => [c.id, c]));
  const picked: Candidate[] = [];
  const missing: string[] = [];
  for (const id of ids) { const c = pool.get(String(id)); if (c) picked.push(c); else missing.push(String(id)); }
  const written: string[] = [];
  const limits = picked.filter((c) => c.kind === 'limit' && c.proposal.threshold).map((c) => c.proposal.threshold!);
  const layers = picked.find((c) => c.kind === 'layers' && c.proposal.design);
  const forbids = picked.filter((c) => c.kind === 'forbid' && c.proposal.design).map((c) => c.proposal.design!);
  if (limits.length || layers || forbids.length) {
    let text = readDesignFile(root);
    if (limits.length) text = withLimits(text, limits);
    if (layers) text = withLayers(text, layers.proposal.design!);
    if (forbids.length) text = withForbid(text, forbids);
    written.push(writeDesignConfig(root, text!));
  }
  const commit = picked.find((c) => c.kind === 'commit' && c.proposal.commit);
  const packs = picked.filter((c) => c.kind === 'pack' && c.proposal.pack).map((c) => c.proposal.pack!);
  if (commit || packs.length) {
    const rc = ruleset.loadRuleConfig(root);
    if (rc.errors && rc.errors.length) throw new Error(rc.errors[0]);
    if (commit) rc.commitMessage = commit.proposal.commit;
    if (packs.length) rc.enable = [...new Set([...(rc.enable || []), ...packs])];
    written.push(ruleset.saveRuleConfig(root, rc));
  }
  for (const c of picked.filter((x) => x.kind === 'rule' && x.proposal.ruleYaml && x.proposal.ruleId)) {
    const yaml = withSeverity(c.proposal.ruleYaml!, (choices[c.id] || {}).severity);
    ruleset.checkRuleYaml(yaml);
    const problems = ruleset.selfTest(yaml);
    if (problems.length) throw new Error(`${c.proposal.ruleId}: ${problems.join(' ')}`);
    written.push(ruleset.writeProjectRule(root, c.proposal.ruleId!, yaml));
  }
  // new code only: the rules whose findings today go into the baseline once the index has them
  const baseline: string[] = [];
  for (const c of picked) {
    const newOnly = (choices[c.id] || {}).newCodeOnly ?? c.newCodeOnly;
    if (!newOnly) continue;
    if (c.proposal.ruleId) baseline.push(c.proposal.ruleId);
    if (c.proposal.threshold && LIMIT_RULES[c.proposal.threshold.key]) baseline.push(LIMIT_RULES[c.proposal.threshold.key]);
    if (c.kind === 'forbid') baseline.push('design-forbidden');
    if (c.kind === 'layers') baseline.push('design-layer');
    if (c.proposal.pack) baseline.push(...packRules(c.proposal.pack).map((r) => r.id));
  }
  return { written, adopted: picked.map((c) => c.id), missing, baseline: [...new Set(baseline)] };
}
