/*
 * The stack profile of a repository: languages (files and lines), frameworks
 * (from manifests), test runners and the linters / analyzers already set up.
 * Discovery uses it to pick the rule packs that fit and to avoid suggesting what
 * another tool already checks. Read-only.
 */
import * as fs from 'fs';
import * as path from 'path';
import { detectNode } from '../tests/runner.js';
import type { CodeAtlasIndex } from '../../shared/types.js';
import type { StackProfile } from '../../shared/discover.js';

/** Framework → the dependency names that reveal it, per manifest kind. */
const FRAMEWORKS: { name: string; npm?: string[]; py?: string[]; go?: string[]; jvm?: string[]; ruby?: string[]; php?: string[]; rust?: string[] }[] = [
  { name: 'React', npm: ['react'] }, { name: 'Next.js', npm: ['next'] }, { name: 'Vue', npm: ['vue'] }, { name: 'Angular', npm: ['@angular/core'] },
  { name: 'Svelte', npm: ['svelte'] }, { name: 'Express', npm: ['express'] }, { name: 'NestJS', npm: ['@nestjs/core'] }, { name: 'Fastify', npm: ['fastify'] },
  { name: 'Electron', npm: ['electron'] }, { name: 'React Native', npm: ['react-native'] },
  { name: 'Django', py: ['django'] }, { name: 'Flask', py: ['flask'] }, { name: 'FastAPI', py: ['fastapi'] }, { name: 'SQLAlchemy', py: ['sqlalchemy'] }, { name: 'pytest', py: ['pytest'] },
  { name: 'Gin', go: ['github.com/gin-gonic/gin'] }, { name: 'Echo', go: ['github.com/labstack/echo'] }, { name: 'gRPC (Go)', go: ['google.golang.org/grpc'] },
  { name: 'Spring', jvm: ['spring-boot', 'springframework'] }, { name: 'Rails', ruby: ['rails'] }, { name: 'Laravel', php: ['laravel/framework'] },
  { name: 'Actix', rust: ['actix-web'] }, { name: 'Axum', rust: ['axum'] }, { name: 'Tokio', rust: ['tokio'] },
];

/** Config files of linters and analyzers (name → file names or patterns). */
const LINTERS: { name: string; files: RegExp }[] = [
  { name: 'ESLint', files: /^(\.eslintrc(\.(js|cjs|json|ya?ml))?|eslint\.config\.(js|mjs|cjs|ts))$/ },
  { name: 'Biome', files: /^biome\.jsonc?$/ },
  { name: 'Prettier', files: /^(\.prettierrc(\.(js|json|ya?ml))?|prettier\.config\.(js|cjs|mjs))$/ },
  { name: 'TypeScript (strict)', files: /^tsconfig(\.[\w-]+)?\.json$/ },
  { name: 'Ruff', files: /^(ruff\.toml|\.ruff\.toml)$/ },
  { name: 'Flake8', files: /^\.flake8$/ },
  { name: 'Pylint', files: /^(\.pylintrc|pylintrc)$/ },
  { name: 'mypy', files: /^(mypy\.ini|\.mypy\.ini)$/ },
  { name: 'golangci-lint', files: /^\.golangci\.(ya?ml|toml|json)$/ },
  { name: 'Checkstyle', files: /^checkstyle\.xml$/ },
  { name: 'PMD', files: /^(pmd|ruleset)\.xml$/ },
  { name: 'SpotBugs', files: /^spotbugs(-exclude)?\.xml$/ },
  { name: 'Clippy', files: /^(clippy|\.clippy)\.toml$/ },
  { name: 'RuboCop', files: /^\.rubocop\.ya?ml$/ },
  { name: 'Semgrep', files: /^\.?semgrep(\.ya?ml)?$/ },
  { name: 'SonarQube', files: /^sonar-project\.properties$/ },
  { name: 'EditorConfig', files: /^\.editorconfig$/ },
];

/** Read a file under the repository, or '' when it is absent or too large. */
function readSmall(abs: string): string {
  try { const st = fs.statSync(abs); if (!st.isFile() || st.size > 2_000_000) return ''; return fs.readFileSync(abs, 'utf8'); } catch { return ''; }
}

/** The files of the index (and the repository's top folder, for dotfiles the index may hide). */
function fileList(root: string, index: CodeAtlasIndex): string[] {
  const out = new Set(index.nodes.filter((n) => n.kind === 'file' && n.path).map((n) => n.path as string));
  try { for (const e of fs.readdirSync(root, { withFileTypes: true })) if (e.isFile()) out.add(e.name); } catch { /* unreadable */ }
  return [...out];
}

/** Docstring style from where docs were found and their tags. */
function docStyle(index: CodeAtlasIndex): string | undefined {
  const count = new Map<string, number>();
  for (const n of index.nodes) {
    const d = n.doc;
    if (!d || !d.text) continue;
    const t = d.text;
    const s = /^\s*(Args|Arguments|Returns|Raises):\s*$/m.test(t) ? 'Google' : /^\s*(Parameters|Returns)\s*\n\s*-{3,}/m.test(t) ? 'NumPy'
      : /:param\s|:returns?:/.test(t) ? 'reST' : /@param\s|@returns?\s/.test(t) ? 'JSDoc / Javadoc' : '';
    if (s) count.set(s, (count.get(s) || 0) + 1);
  }
  const best = [...count.entries()].sort((a, b) => b[1] - a[1])[0];
  const total = [...count.values()].reduce((a, b) => a + b, 0);
  return best && total >= 10 && best[1] / total >= 0.8 ? best[0] : undefined;
}

/** The stack profile of a repository from its index and manifests. */
export function detectStack(root: string, index: CodeAtlasIndex): StackProfile {
  const langs = new Map<string, { files: number; loc: number }>();
  for (const n of index.nodes) {
    if (n.kind !== 'file' || !n.language || n.test) continue;
    const l = langs.get(n.language) || { files: 0, loc: 0 };
    l.files++; l.loc += n.fileMetrics ? n.fileMetrics.loc : 0;
    langs.set(n.language, l);
  }
  const files = fileList(root, index);
  const frameworks = new Map<string, string>();
  const runners = new Set<string>();
  /** Record a framework once, with the manifest that shows it. */
  const found = (name: string, via: string) => { if (!frameworks.has(name)) frameworks.set(name, via); };
  for (const rel of files) {
    const base = rel.split('/').pop() || rel;
    if (rel.includes('node_modules/') || rel.includes('/vendor/')) continue;
    const abs = path.join(root, rel);
    if (base === 'package.json') {
      let pkg: { dependencies?: Record<string, string>; devDependencies?: Record<string, string>; peerDependencies?: Record<string, string> } = {};
      try { pkg = JSON.parse(readSmall(abs) || '{}'); } catch { continue; }
      const deps = { ...pkg.dependencies, ...pkg.devDependencies, ...pkg.peerDependencies };
      for (const f of FRAMEWORKS) if (f.npm && f.npm.some((d) => d in deps)) found(f.name, rel);
      runners.add(detectNode(path.dirname(abs)).framework);
    } else if (/^(pyproject\.toml|requirements[\w.-]*\.txt|setup\.(py|cfg)|Pipfile)$/.test(base)) {
      const t = readSmall(abs).toLowerCase();
      for (const f of FRAMEWORKS) if (f.py && f.py.some((d) => new RegExp(`(^|[\\s"'\\[,])${d}([\\s"'<>=~!\\],;]|$)`, 'm').test(t))) found(f.name, rel);
      if (/\bpytest\b/.test(t)) runners.add('pytest');
    } else if (base === 'go.mod') {
      const t = readSmall(abs);
      for (const f of FRAMEWORKS) if (f.go && f.go.some((d) => t.includes(d))) found(f.name, rel);
      runners.add('go test');
    } else if (/^(pom\.xml|build\.gradle(\.kts)?)$/.test(base)) {
      const t = readSmall(abs);
      for (const f of FRAMEWORKS) if (f.jvm && f.jvm.some((d) => t.includes(d))) found(f.name, rel);
      runners.add(/junit-jupiter|junit5/.test(t) ? 'JUnit 5' : /junit/.test(t) ? 'JUnit' : base === 'pom.xml' ? 'Maven Surefire' : 'Gradle test');
    } else if (base === 'Gemfile') {
      const t = readSmall(abs);
      for (const f of FRAMEWORKS) if (f.ruby && f.ruby.some((d) => new RegExp(`gem ['"]${d}['"]`).test(t))) found(f.name, rel);
      runners.add(/rspec/.test(t) ? 'RSpec' : 'Minitest');
    } else if (base === 'composer.json') {
      const t = readSmall(abs);
      for (const f of FRAMEWORKS) if (f.php && f.php.some((d) => t.includes(`"${d}"`))) found(f.name, rel);
    } else if (base === 'Cargo.toml') {
      const t = readSmall(abs);
      for (const f of FRAMEWORKS) if (f.rust && f.rust.some((d) => new RegExp(`^${d}\\s*=`, 'm').test(t))) found(f.name, rel);
      runners.add('cargo test');
    }
  }
  const linters: { name: string; file: string }[] = [];
  const seen = new Set<string>();
  for (const rel of files) {
    if (rel.includes('node_modules/')) continue;
    const base = rel.split('/').pop() || rel;
    for (const l of LINTERS) {
      if (seen.has(l.name) || !l.files.test(base)) continue;
      if (l.name === 'TypeScript (strict)' && !/"strict"\s*:\s*true/.test(readSmall(path.join(root, rel)))) continue;
      seen.add(l.name); linters.push({ name: l.name, file: rel });
    }
    if (base === 'pyproject.toml' && !seen.has('Ruff') && /^\[tool\.ruff/m.test(readSmall(path.join(root, rel)))) { seen.add('Ruff'); linters.push({ name: 'Ruff', file: rel }); }
  }
  return {
    // code only: docs and data files (Markdown, YAML, JSON, SVG…) have no measured lines
    languages: [...langs.entries()].filter(([, v]) => v.loc > 0).map(([name, v]) => ({ name, ...v })).sort((a, b) => b.loc - a.loc || b.files - a.files),
    frameworks: [...frameworks.entries()].map(([name, via]) => ({ name, via })),
    testRunners: [...runners].sort(),
    linters,
    docStyle: docStyle(index),
  };
}
