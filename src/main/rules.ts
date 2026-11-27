/*
 * Project rules: ast-grep `scan` over a project with
 *   - bundled link rules            (rules/links: HTTP routes / clients, topics)
 *   - the project's own rules        (codeatlas/rules/*.yml)
 *   - the project's sgconfig.yml     (ruleDirs / utilDirs, if present)
 *   - the user's extra rules folder  (Settings → Extra rules directory)
 *
 * Every rule is an ordinary ast-grep rule. `metadata.codeatlas.kind` says what
 * a match means to Code Atlas:
 *   finding  (default) → a finding attached to the enclosing symbol
 *   relation → a custom edge: { relation: emits_event, target: $NAME }
 *   link     → a cross-project link site: { role: route|client|producer|consumer,
 *              method, path, topic, handler } (consumed by links.ts)
 * Rule documents may use `languages: [...]` (Code Atlas extension) instead of
 * `language:`; they are expanded into one rule per language for the CLI.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as crypto from 'crypto';
import { spawn } from 'child_process';
import YAML from 'yaml';
import { APP_ROOT } from './paths.js';
import { isTestPath } from '../shared/model.js';
import { sanitizeRule } from './indexer/astgrep.js';
import { ensureLanguages, LANGUAGES } from './indexer/langs.js';
import type { Finding, LinkSite } from '../shared/types.js';

/** One raw match reported by the structural scan. */
export interface ScanMatch {
  ruleId: string;
  severity: string;
  message: string;
  note?: string;
  file: string;
  line: number;
  endLine: number;
  column: number;
  text: string;
  replacement?: string;
  language?: string;
  metadata?: Record<string, unknown>;
  vars: Record<string, string>;
}

/** A graph relation produced by a relation rule. */
export interface CustomRelation { ruleId: string; relation: string; target: string; file: string; line: number }

/** Missing-documentation checks: all symbols, only public ones, or none. */
export type DocsMode = 'on' | 'public' | 'off';

/** Everything a rule scan returns: findings, custom relations, link sites and rule summaries. */
export interface ScanResult { findings: Finding[]; relations: CustomRelation[]; sites: LinkSite[]; rules: RuleInfo[]; errors: string[] }

/** Summary of one loaded rule and how often it matched. */
export interface RuleInfo { id: string; kind: string; category?: string; severity: string; message: string; languages: string[]; source: string }

const CLI_PKG: Record<string, string> = {
  'linux x64': '@ast-grep/cli-linux-x64-gnu', 'linux arm64': '@ast-grep/cli-linux-arm64-gnu',
  'darwin x64': '@ast-grep/cli-darwin-x64', 'darwin arm64': '@ast-grep/cli-darwin-arm64',
  'win32 x64': '@ast-grep/cli-win32-x64-msvc', 'win32 arm64': '@ast-grep/cli-win32-arm64-msvc', 'win32 ia32': '@ast-grep/cli-win32-ia32-msvc',
};

/** The ast-grep CLI binary (bundled platform package → PATH). */
export function cliPath(): string {
  const exe = process.platform === 'win32' ? 'ast-grep.exe' : 'ast-grep';
  const pkg = CLI_PKG[`${process.platform} ${process.arch}`];
  const candidates = [pkg ? path.join(APP_ROOT, 'node_modules', pkg, exe) : '', path.join(APP_ROOT, 'node_modules', '@ast-grep', 'cli', exe)];
  for (const c of candidates) {
    const p = c.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
    if (c && fs.existsSync(p)) return p;
  }
  return exe;
}

/** Rule directories for a project, lowest precedence first (bundled, extra, sgconfig, then the project's codeatlas/rules). */
export function ruleSources(root: string, extraDirs?: string[], docs: DocsMode = 'on'): { ruleDirs: string[]; utilDirs: string[] } {
  const ruleDirs = [path.join(APP_ROOT, 'rules', 'links'), ...(docs === 'off' ? [] : [path.join(APP_ROOT, 'rules', 'docs')]), path.join(APP_ROOT, 'rules', 'design')];
  const utilDirs: string[] = [];
  for (const d of extraDirs || []) if (d) ruleDirs.push(d);
  const sg = ['sgconfig.yml', 'sgconfig.yaml'].map((f) => path.join(root, f)).find((f) => fs.existsSync(f));
  if (sg) {
    try {
      const cfg = YAML.parse(fs.readFileSync(sg, 'utf8')) as { ruleDirs?: string[]; utilDirs?: string[] } | null;
      for (const d of (cfg && cfg.ruleDirs) || []) ruleDirs.push(path.resolve(root, d));
      for (const d of (cfg && cfg.utilDirs) || []) utilDirs.push(path.resolve(root, d));
    } catch { /* malformed sgconfig — ignored */ }
  }
  ruleDirs.push(path.join(root, 'codeatlas', 'rules')); // last: a project rule replaces a default rule with the same id
  return { ruleDirs: ruleDirs.filter((d) => fs.existsSync(d)), utilDirs: utilDirs.filter((d) => fs.existsSync(d)) };
}

/** List the YAML files in a rules folder (recursive). */
function yamlFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    let entries: fs.Dirent[] = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.isDirectory()) { if (!['languages', 'lang', '__tests__', 'tests', 'rule-tests'].includes(e.name)) walk(path.join(d, e.name)); }
      else if (/\.ya?ml$/.test(e.name)) out.push(path.join(d, e.name));
    }
  };
  walk(dir);
  return out.sort();
}

/** One rule document as written in YAML, including Code Atlas metadata. */
interface RuleDoc { id?: string; language?: string; languages?: string[]; severity?: string; message?: string; metadata?: { codeatlas?: Record<string, unknown> } }

/**
 * Expand rule files into a temp sgconfig project. Returns its config path and the rule list.
 * Later folders win on a duplicate id (a project rule replaces a default one); ids in `codeatlas/rules.yml` `disabled` are
 * skipped and its `severity` overrides applied. A `tag` gives a separate folder (a one-off scan, e.g. a standards check, beside the index).
 */
export function prepareRules(root: string, extraDirs?: string[], docs: DocsMode = 'on', tag = ''): { config: string | null; rules: RuleInfo[]; errors: string[] } {
  const { ruleDirs, utilDirs } = ruleSources(root, extraDirs, docs);
  const errors: string[] = [];
  const rules: RuleInfo[] = [];
  const hash = crypto.createHash('sha1').update(path.resolve(root)).digest('hex').slice(0, 16) + (tag ? '-' + tag : '');
  const work = path.join(process.env.CODEATLAS_CACHE_DIR || path.join(os.homedir(), '.cache', 'codeatlas'), hash, 'sg');
  fs.rmSync(work, { recursive: true, force: true });
  fs.mkdirSync(path.join(work, 'rules'), { recursive: true });
  const rcfg = loadRuleConfigLite(root);
  // Later folders win: a project rule with a default rule's id replaces it.
  const chosen = new Map<string, { doc: RuleDoc; file: string }>();
  for (const dir of ruleDirs) {
    for (const file of yamlFiles(dir)) {
      let docs: RuleDoc[];
      try { docs = YAML.parseAllDocuments(fs.readFileSync(file, 'utf8')).map((d) => d.toJS() as RuleDoc).filter(Boolean); } catch (e) { errors.push(`${file}: ${(e as Error).message}`); continue; }
      for (const doc of docs) {
        if (!doc || typeof doc !== 'object' || !doc.id || (doc as { rules?: unknown }).rules) continue; // language packs are not scan rules
        const langs = doc.languages && doc.languages.length ? doc.languages : doc.language ? [doc.language] : [];
        if (!langs.length) { errors.push(`${file}: rule ${doc.id} has no language`); continue; }
        chosen.delete(doc.id);
        chosen.set(doc.id, { doc, file });
      }
    }
  }
  let n = 0;
  for (const { doc: d0, file } of chosen.values()) {
    if (rcfg.disabled.has(d0.id!)) continue; // codeatlas/rules.yml: disabled
    const doc: RuleDoc = rcfg.severity[d0.id!] ? { ...d0, severity: rcfg.severity[d0.id!] } : d0;
    const langs = doc.languages && doc.languages.length ? doc.languages : [doc.language!];
    const meta = (doc.metadata && doc.metadata.codeatlas) || {};
    rules.push({ id: doc.id!, kind: String(meta.kind || 'finding'), category: typeof meta.category === 'string' ? meta.category : undefined, severity: doc.severity || 'hint', message: doc.message || '', languages: langs, source: path.relative(root, file).startsWith('..') ? file : path.relative(root, file) });
    for (const lang of langs) {
      const { languages: _l, examples: _e, ...rest } = doc as RuleDoc & { examples?: unknown };
      // Drop branches whose node kinds this grammar lacks (one rule, several dialects).
      const napiLang = napiName(lang);
      if (napiLang && langs.length > 1) {
        const r = sanitizeRule(napiLang, (rest as { rule?: unknown }).rule);
        if (r === null) continue;
        (rest as { rule?: unknown }).rule = r;
      }
      const out = { ...rest, id: langs.length > 1 ? `${doc.id}@${lang}` : doc.id, language: lang, severity: doc.severity || 'hint' };
      fs.writeFileSync(path.join(work, 'rules', `${String(++n).padStart(4, '0')}.yml`), YAML.stringify(out));
    }
  }
  if (!n) return { config: null, rules, errors };
  const cfg = { ruleDirs: [path.join(work, 'rules')], utilDirs };
  const config = path.join(work, 'sgconfig.yml');
  fs.writeFileSync(config, YAML.stringify(cfg));
  return { config, rules, errors };
}

/** Disabled rules and severity overrides from codeatlas/rules.yml (see ruleset.ts; read here without importing it). */
function loadRuleConfigLite(root: string): { disabled: Set<string>; severity: Record<string, string> } {
  try {
    const doc = (YAML.parse(fs.readFileSync(path.join(root, 'codeatlas', 'rules.yml'), 'utf8')) || {}) as { disabled?: unknown; severity?: Record<string, unknown> };
    const severity: Record<string, string> = {};
    for (const [k, v] of Object.entries(doc.severity || {})) if (['error', 'warning', 'info', 'hint'].includes(String(v))) severity[k] = String(v);
    return { disabled: new Set(Array.isArray(doc.disabled) ? doc.disabled.map(String) : []), severity };
  } catch { return { disabled: new Set(), severity: {} }; }
}

/** One JSON match from the scan CLI. */
interface CliMatch {
  text: string; file: string; ruleId: string; severity: string; message: string; note?: string; language?: string; replacement?: string;
  range: { start: { line: number; column: number }; end: { line: number; column: number } };
  metaVariables?: { single?: Record<string, { text: string }>; multi?: Record<string, { text: string }[]> };
  metadata?: Record<string, unknown>;
}

/** ast-grep CLI language name → napi language id (when it has a grammar here). */
export function napiName(lang: string): string | null {
  const avail = ensureLanguages();
  if (avail.has(lang)) return lang;
  const lower = lang.toLowerCase().replace('#', 'sharp');
  const hit = Object.keys(LANGUAGES).find((k) => k.toLowerCase() === lower);
  return hit && avail.has(hit) ? hit : null;
}

/** Run `ast-grep scan` with the expanded rules over `root`. */
export function runScan(root: string, config: string, timeoutMs = 120000): Promise<{ matches: ScanMatch[]; error?: string }> {
  return new Promise((resolve) => {
    const child = spawn(cliPath(), ['scan', '-c', config, '--json=stream', '--include-metadata', root], { cwd: root, windowsHide: true });
    let buf = '', err = '';
    const matches: ScanMatch[] = [];
    const take = (line: string) => {
      if (!line.trim()) return;
      try {
        const m = JSON.parse(line) as CliMatch;
        const vars: Record<string, string> = {};
        for (const [k, v] of Object.entries((m.metaVariables && m.metaVariables.single) || {})) vars[k] = v.text;
        for (const [k, v] of Object.entries((m.metaVariables && m.metaVariables.multi) || {})) vars[k] = v.map((x) => x.text).filter((t) => t !== ',').join(', ');
        const rel = path.isAbsolute(m.file) ? path.relative(root, m.file) : m.file;
        matches.push({
          ruleId: m.ruleId.replace(/@[^@]+$/, ''), severity: m.severity, message: m.message, note: m.note, language: m.language,
          file: rel.split(path.sep).join('/'), line: m.range.start.line + 1, endLine: m.range.end.line + 1, column: m.range.start.column,
          text: m.text, replacement: m.replacement, metadata: m.metadata, vars,
        });
      } catch { /* partial line */ }
    };
    const timer = setTimeout(() => { child.kill(); }, timeoutMs);
    child.stdout.on('data', (d: Buffer) => {
      buf += d.toString();
      let i: number;
      while ((i = buf.indexOf('\n')) >= 0) { take(buf.slice(0, i)); buf = buf.slice(i + 1); }
    });
    child.stderr.on('data', (d: Buffer) => { err += d.toString(); });
    child.on('error', (e) => { clearTimeout(timer); resolve({ matches, error: e.message }); });
    child.on('close', (code) => {
      clearTimeout(timer);
      take(buf);
      resolve({ matches, error: code && code !== 0 && !matches.length ? err.trim().split('\n').slice(0, 6).join('\n') || `ast-grep exited ${code}` : undefined });
    });
  });
}

/** Public-API heuristic for docs findings (language conventions). */
function isPublic(m: ScanMatch): boolean {
  const name = m.vars.NAME || '';
  const head = m.text.split('\n')[0];
  if (m.language === 'Go') return /^[A-Z]/.test(name) || !name;
  if (m.language === 'Python') return !name.startsWith('_');
  if (/\b(private|protected|internal)\b/.test(head) || /^#/.test(name)) return false;
  if (m.language === 'Rust') return /\bpub\b/.test(head);
  return true;
}

const HTTP = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);
/** Normalize an HTTP method captured by a link rule (upper case, or undefined). */
function httpMethod(v: string | undefined): string | undefined {
  if (!v) return undefined;
  const m = unquote(v).toUpperCase().replace(/MAPPING$/, '');
  return HTTP.has(m) ? m : undefined;
}

/** Strip quotes and string prefixes from a captured string literal. */
const unquote = (s: string) => s.trim().replace(/^[rRbBuUfF]*(['"`])([\s\S]*)\1$/, '$2');

/** `$VAR` → captured text (values that are not metavariables are literals). */
function metaValue(v: unknown, vars: Record<string, string>): string | undefined {
  if (v == null) return undefined;
  const s = String(v);
  return /^\$[A-Z_][A-Z0-9_]*$/.test(s) ? vars[s.slice(1)] : s;
}

/** Scan a project (or, with `target`, a scratch folder using the project's rules) and classify matches. */
export async function scanProject(root: string, opts?: { extraDirs?: string[]; docs?: DocsMode; onProgress?: (m: string) => void; target?: string; tag?: string }): Promise<ScanResult> {
  const docs = (opts && opts.docs) || 'on';
  const prep = prepareRules(root, opts && opts.extraDirs, docs, opts && opts.tag);
  // `target`: scan another folder (a scratch copy of some files) with this project's rules.
  const scanDir = (opts && opts.target) || root;
  const result: ScanResult = { findings: [], relations: [], sites: [], rules: prep.rules, errors: [...prep.errors] };
  if (!prep.config) return result;
  if (opts && opts.onProgress) opts.onProgress(`ast-grep scan: ${prep.rules.length} rules…`);
  let { matches, error } = await runScan(scanDir, prep.config);
  // One invalid rule must not block the others: drop it and retry.
  for (let attempt = 0; error && attempt < 10; attempt++) {
    const bad = /Cannot parse rule (\S+\.ya?ml)/.exec(error);
    if (!bad || !fs.existsSync(bad[1])) break;
    let id = path.basename(bad[1]);
    try { id = String((YAML.parse(fs.readFileSync(bad[1], 'utf8')) as { id?: string }).id || id); } catch { /* keep file name */ }
    result.errors.push(`rule ${id}: ${error.split('\n').filter((l) => /╰▻/.test(l)).map((l) => l.replace(/^.*╰▻\s*/, '')).pop() || 'invalid'}`);
    fs.unlinkSync(bad[1]);
    ({ matches, error } = await runScan(scanDir, prep.config));
  }
  if (error) result.errors.push(error);
  // A one-off scan (a tag) removes its expanded rules.
  if (opts && opts.tag) fs.rmSync(path.dirname(prep.config), { recursive: true, force: true });
  const kindOf = new Map(prep.rules.map((r) => [r.id, r.kind]));
  for (const m of matches) {
    const meta = (m.metadata && (m.metadata.codeatlas as Record<string, unknown>)) || {};
    const kind = String(meta.kind || kindOf.get(m.ruleId) || 'finding');
    if (kind === 'link') {
      const role = String(meta.role || '') as LinkSite['role'];
      if (!['route', 'client', 'producer', 'consumer'].includes(role)) continue;
      const method = metaValue(meta.method, m.vars);
      const p = metaValue(meta.path, m.vars);
      const topic = metaValue(meta.topic, m.vars);
      const handler = metaValue(meta.handler, m.vars);
      result.sites.push({
        role, file: m.file, line: m.line, rule: m.ruleId,
        method: httpMethod(method),
        path: p ? unquote(p) : undefined, topic: topic ? unquote(topic) : undefined,
        handler: handler === 'next-definition' ? '@next' : handler ? handler.split(/[.\s(]/).filter(Boolean).pop() : undefined,
      });
    } else if (kind === 'relation') {
      const relation = String(meta.relation || 'uses');
      const target = metaValue(meta.target || '$NAME', m.vars);
      if (target) result.relations.push({ ruleId: m.ruleId, relation, target: unquote(target), file: m.file, line: m.line });
    } else {
      const category = typeof meta.category === 'string' ? meta.category : undefined;
      if (category === 'docs' && docs === 'public' && !isPublic(m)) continue;
      if ((category === 'docs' || category === 'design') && isTestPath(m.file)) continue; // tests need no docs or design review
      result.findings.push({
        category,
        rule: m.ruleId, severity: (['error', 'warning', 'info', 'hint'].includes(m.severity) ? m.severity : 'info') as Finding['severity'],
        message: m.message || m.ruleId, note: m.note, file: m.file, line: m.line, endLine: m.endLine, text: m.text.slice(0, 400),
        fix: m.replacement !== undefined && m.replacement !== m.text ? m.replacement : undefined,
      });
    }
  }
  return result;
}
