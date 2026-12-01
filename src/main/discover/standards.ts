/*
 * Standards packs for the stack: bundled rule sets mapped to industry
 * catalogues (rules/standards/<pack>: security rules tagged with CWE ids and
 * OWASP Top 10:2025 categories). A pack the project has not turned on is
 * scanned once on the repository to show what it would flag, for the
 * languages the repository has, before it is suggested.
 */
import * as fs from 'fs';
import * as path from 'path';
import YAML from 'yaml';
import { APP_ROOT } from '../paths.js';
import { scanProject, standardsPacks, enabledPacks } from '../rules.js';
import type { CodeAtlasIndex } from '../../shared/types.js';
import type { Candidate, StackProfile } from '../../shared/discover.js';

/** One rule of a pack as the preview needs it. */
interface PackRule { id: string; language: string; cwe: string[]; owasp: string[] }

/** The rules of a pack (id, language, standards tags). */
export function packRules(pack: string): PackRule[] {
  const dir = path.join(APP_ROOT, 'rules', 'standards', pack);
  const out: PackRule[] = [];
  let files: string[] = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.yml')); } catch { return out; }
  for (const f of files) for (const d of YAML.parseAllDocuments(fs.readFileSync(path.join(dir, f), 'utf8'))) {
    const r = d.toJS() as { id?: string; language?: string; languages?: string[]; metadata?: { codeatlas?: { standards?: { cwe?: string[]; owasp?: string[] } } } } | null;
    if (!r || !r.id) continue;
    const st = (r.metadata && r.metadata.codeatlas && r.metadata.codeatlas.standards) || {};
    out.push({ id: r.id, language: (r.languages && r.languages[0]) || r.language || '', cwe: st.cwe || [], owasp: st.owasp || [] });
  }
  return out;
}

/** Index language names → pack language names (the pack uses ast-grep's). */
const SAME: Record<string, string[]> = { TypeScript: ['TypeScript', 'Tsx'], JavaScript: ['JavaScript'], Python: ['Python'], Go: ['Go'], Java: ['Java'], Kotlin: ['Kotlin'], CSharp: ['CSharp'], 'C#': ['CSharp'], Rust: ['Rust'], Ruby: ['Ruby'], PHP: ['Php'], Php: ['Php'], C: ['C'], 'C++': ['Cpp'], Cpp: ['Cpp'], Swift: ['Swift'], Scala: ['Scala'], HTML: ['Html'], Html: ['Html'] };

/** Analyzers that already check security, so a pack's findings may overlap theirs. */
const SECURITY_TOOLS = /Semgrep|SonarQube|CodeQL|ESLint|Ruff|golangci|SpotBugs|Bandit/i;

/**
 * Suggest the standards packs the project has not turned on, each previewed on the repository:
 * how many of its rules apply to the stack's languages, which CWE / OWASP categories they cover, and what they flag today.
 */
export async function standardsCandidates(root: string, index: CodeAtlasIndex, stack: StackProfile): Promise<Candidate[]> {
  const on = new Set(enabledPacks(root));
  const langs = new Set(stack.languages.flatMap((l) => SAME[l.name] || [l.name]));
  const out: Candidate[] = [];
  for (const pack of standardsPacks().filter((p) => !on.has(p))) {
    const rules = packRules(pack).filter((r) => langs.has(r.language));
    if (!rules.length) continue;
    const ids = new Set(rules.map((r) => r.id));
    let counts = new Map<string, { n: number; file: string; line: number }>();
    try {
      const scan = await scanProject(root, { extraDirs: [path.join(APP_ROOT, 'rules', 'standards', pack)], tag: `discover-${pack}` });
      for (const f of scan.findings) {
        const id = f.rule.replace(/@.*$/, '');
        if (!ids.has(id)) continue;
        const c = counts.get(id) || { n: 0, file: f.file, line: f.line };
        c.n++;
        counts.set(id, c);
      }
    } catch { counts = new Map(); }
    const matches = [...counts.values()].reduce((t, c) => t + c.n, 0);
    const cwe = [...new Set(rules.flatMap((r) => r.cwe))].sort((a, b) => Number(a.slice(4)) - Number(b.slice(4)));
    const owasp = [...new Set(rules.flatMap((r) => r.owasp))].sort();
    const overlap = stack.linters.filter((l) => SECURITY_TOOLS.test(l.name)).map((l) => l.name);
    const forLangs = [...new Set(rules.map((r) => r.language))];
    out.push({
      id: `pack:${pack}`, source: 'standard', kind: 'pack',
      title: `${pack[0].toUpperCase()}${pack.slice(1)} rules for ${forLangs.join(', ')} (${rules.length})`,
      why: `${rules.length} rules for your languages, covering ${cwe.length} CWE weaknesses${owasp.length ? ` in ${owasp.length} OWASP Top 10:2025 categories` : ''}. ${matches ? `They flag ${matches} place${matches === 1 ? '' : 's'} today.` : 'They flag nothing today; turning them on keeps it that way.'}${overlap.length ? ` You also run ${overlap.join(', ')}; some checks may overlap.` : ''}`,
      standards: { cwe: cwe.slice(0, 12), owasp, iso25010: ['security'] },
      evidence: { support: rules.length },
      preview: {
        matches, files: new Set([...counts.values()].map((c) => c.file)).size,
        sample: [...counts.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 6).map(([id, c]) => ({ file: c.file, line: c.line, text: `${id} ×${c.n}` })),
      },
      proposal: { pack },
      severity: 'warning', newCodeOnly: matches > 0, confidence: 'high',
    });
  }
  return out;
}
