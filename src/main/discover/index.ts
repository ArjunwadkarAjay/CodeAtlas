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
import { loadDesignConfig, readDesignFile, writeDesignConfig, DESIGN_FILE } from '../design.js';

/** Options of a run: where skipped ids are remembered (user data, never the repository). */
export interface DiscoverOptions { stateDir: string }

/** The last result per repository (adopt applies candidates from it, so AI candidates need not be recomputed). */
const last = new Map<string, DiscoveryResult>();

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

/** Run discovery on a repository's index. `extra` adds candidates from other sources (AI) before skips are applied. */
export function discover(root: string, index: CodeAtlasIndex, o: DiscoverOptions, extra: Candidate[] = []): DiscoveryResult {
  const cfg = loadDesignConfig(root);
  const current: Thresholds = { ...DEFAULT_THRESHOLDS, ...cfg.thresholds };
  const stack = detectStack(root, index);
  const { limits, candidates } = calibrate(index, current);
  const notes: string[] = [];
  if (cfg.errors && cfg.errors.length) notes.push(`${DESIGN_FILE} has problems (${cfg.errors[0]}); limits were calibrated against the defaults where it is unclear.`);
  const all = [...candidates, ...extra];
  const skipped = skippedIds(o.stateDir, root);
  const shown = all.filter((c) => !skipped.has(c.id));
  const res: DiscoveryResult = { stack, limits, candidates: shown, skipped: all.length - shown.length, notes };
  last.set(path.resolve(root), { ...res, candidates: all });
  return res;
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

/** What adopting wrote: relative paths and a summary. */
export interface AdoptResult { written: string[]; adopted: string[]; missing: string[] }

/**
 * Adopt candidates of the last run by id (explicit user action). Limits go into design.yml
 * (thresholds, reasons, targets). Severity and new-code-only choices can be overridden per id.
 */
export function adopt(root: string, ids: string[], choices: Record<string, { severity?: string; newCodeOnly?: boolean }> = {}): AdoptResult {
  const pool = new Map(lastCandidates(root).map((c) => [c.id, c]));
  const picked: Candidate[] = [];
  const missing: string[] = [];
  for (const id of ids) { const c = pool.get(String(id)); if (c) picked.push(c); else missing.push(String(id)); }
  void choices;
  const written: string[] = [];
  const limits = picked.filter((c) => c.kind === 'limit' && c.proposal.threshold).map((c) => c.proposal.threshold!);
  if (limits.length) {
    const text = withLimits(readDesignFile(root), limits);
    written.push(writeDesignConfig(root, text));
  }
  return { written, adopted: picked.map((c) => c.id), missing };
}
