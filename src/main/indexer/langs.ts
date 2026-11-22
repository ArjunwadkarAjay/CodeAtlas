/*
 * Language registry for the ast-grep indexer.
 *
 * @ast-grep/napi ships TypeScript, Tsx, JavaScript, Html and Css. Every other
 * language comes from an `@ast-grep/lang-<name>` package (prebuilt
 * tree-sitter parsers) registered once with registerDynamicLanguage().
 * Projects can add more grammars in codeatlas/languages.json (see
 * registerCustomLanguages).
 */
import * as fs from 'fs';
import * as path from 'path';
import { registerDynamicLanguage, type DynamicLangRegistrations } from '@ast-grep/napi';

/** Language id (as understood by napi) → file extensions. */
export const LANGUAGES: Record<string, { extensions: string[]; pack: string; label: string }> = {
  TypeScript: { extensions: ['ts', 'mts', 'cts'], pack: 'typescript', label: 'TypeScript' },
  Tsx: { extensions: ['tsx'], pack: 'typescript', label: 'TypeScript' },
  JavaScript: { extensions: ['js', 'jsx', 'mjs', 'cjs'], pack: 'typescript', label: 'JavaScript' },
  Html: { extensions: ['html', 'htm', 'vue', 'svelte'], pack: 'none', label: 'HTML' },
  Css: { extensions: ['css'], pack: 'none', label: 'CSS' },
  python: { extensions: ['py', 'pyi'], pack: 'python', label: 'Python' },
  go: { extensions: ['go'], pack: 'go', label: 'Go' },
  java: { extensions: ['java'], pack: 'java', label: 'Java' },
  kotlin: { extensions: ['kt', 'kts'], pack: 'kotlin', label: 'Kotlin' },
  csharp: { extensions: ['cs'], pack: 'csharp', label: 'C#' },
  rust: { extensions: ['rs'], pack: 'rust', label: 'Rust' },
  ruby: { extensions: ['rb', 'rake'], pack: 'ruby', label: 'Ruby' },
  php: { extensions: ['php'], pack: 'php', label: 'PHP' },
  swift: { extensions: ['swift'], pack: 'swift', label: 'Swift' },
  c: { extensions: ['c', 'h'], pack: 'c', label: 'C' },
  cpp: { extensions: ['cpp', 'cc', 'cxx', 'hpp', 'hh', 'hxx'], pack: 'cpp', label: 'C++' },
  scala: { extensions: ['scala', 'sc'], pack: 'scala', label: 'Scala' },
  lua: { extensions: ['lua'], pack: 'lua', label: 'Lua' },
  elixir: { extensions: ['ex', 'exs'], pack: 'elixir', label: 'Elixir' },
  bash: { extensions: ['sh', 'bash', 'zsh'], pack: 'bash', label: 'Bash' },
  dart: { extensions: ['dart'], pack: 'dart', label: 'Dart' },
  haskell: { extensions: ['hs'], pack: 'haskell', label: 'Haskell' },
  sql: { extensions: ['sql'], pack: 'sql', label: 'SQL' },
};

const DYNAMIC = ['python', 'go', 'java', 'kotlin', 'csharp', 'rust', 'ruby', 'php', 'swift', 'c', 'cpp', 'scala', 'lua', 'elixir', 'bash', 'dart', 'haskell', 'sql'];

/** Files that are shown in the graph even though no grammar parses them. */
export const TEXT_EXTENSIONS: Record<string, string> = {
  pl: 'Perl', pm: 'Perl', m: 'Objective-C', mm: 'Objective-C', r: 'R', groovy: 'Groovy', gradle: 'Groovy', proto: 'Protobuf',
  gd: 'GDScript', lisp: 'Lisp', clj: 'Clojure', erl: 'Erlang', fs: 'F#', ml: 'OCaml', zig: 'Zig', nim: 'Nim', jl: 'Julia',
  vb: 'Visual Basic', bsl: 'BSL', tf: 'Terraform', nix: 'Nix', sol: 'Solidity',
};

const byExt = new Map<string, string>();
for (const [lang, info] of Object.entries(LANGUAGES)) for (const e of info.extensions) byExt.set(e, lang);

let registered: Set<string> | null = null;
const failures: Record<string, string> = {};

/** Register every available dynamic language (once per process). */
export function ensureLanguages(): Set<string> {
  if (registered) return registered;
  registered = new Set(['TypeScript', 'Tsx', 'JavaScript', 'Html', 'Css']);
  const regs: DynamicLangRegistrations = {};
  for (const name of DYNAMIC) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const mod = require(`@ast-grep/lang-${name}`) as { libraryPath: string; extensions: string[]; languageSymbol?: string; expandoChar?: string };
      const lib = mod.libraryPath.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
      if (!fs.existsSync(lib)) throw new Error(`parser not found: ${lib}`);
      regs[name] = { libraryPath: lib, extensions: mod.extensions, languageSymbol: mod.languageSymbol, expandoChar: mod.expandoChar };
    } catch (e) {
      failures[name] = (e as Error).message;
    }
  }
  try {
    registerDynamicLanguage(regs);
    for (const k of Object.keys(regs)) registered.add(k);
  } catch (e) {
    for (const k of Object.keys(regs)) failures[k] = (e as Error).message;
  }
  return registered;
}

/** Language for a path, or null when no grammar is available. */
export function langForPath(p: string): string | null {
  const m = /\.([^./]+)$/.exec(p);
  if (!m) return null;
  const lang = byExt.get(m[1].toLowerCase());
  if (!lang) return null;
  return ensureLanguages().has(lang) ? lang : null;
}

/** Human label for a file's language (also for files without a grammar). */
export function languageLabel(p: string): string {
  const m = /\.([^./]+)$/.exec(p);
  const ext = m ? m[1].toLowerCase() : '';
  const lang = byExt.get(ext);
  if (lang) return LANGUAGES[lang].label;
  return TEXT_EXTENSIONS[ext] || ext || 'text';
}

/** Is this a file worth listing in the graph? (source in any known language) */
export function isSourceFile(p: string): boolean {
  const m = /\.([^./]+)$/.exec(p);
  const ext = m ? m[1].toLowerCase() : '';
  return byExt.has(ext) && ext !== 'html' && ext !== 'htm' && ext !== 'css' || Object.prototype.hasOwnProperty.call(TEXT_EXTENSIONS, ext) || /\.(vue|svelte)$/.test(p);
}

/** Languages with a working grammar and those that failed to load. */
export function languageStatus(): { available: string[]; failed: Record<string, string> } {
  return { available: [...ensureLanguages()].sort(), failed: { ...failures } };
}

/** Name of the language pack that handles a language. */
export function packFor(lang: string): string {
  return LANGUAGES[lang] ? LANGUAGES[lang].pack : 'none';
}

/** Rules directory bundled with the app (rules/lang, rules/links). */
export function bundledRulesDir(appRoot: string): string {
  return path.join(appRoot, 'rules');
}
