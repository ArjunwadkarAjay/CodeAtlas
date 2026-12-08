#!/usr/bin/env node
/** The `codeatlas` command line: sync, search, read, impact, grep, rewrite, scan, docs-check, behaviour-check, ai-context, wiki, workspace, MCP, serve and remote sessions. */
/*
 * codeatlas — command-line companion of the Code Atlas app.
 *
 * Keeps a repository's code graph in sync, builds merged graphs for
 * OpenWiki workspaces (`openwiki link`), answers search / read / impact and
 * ast-grep queries, also as an MCP server. Wiki generation and workspace
 * linking are OpenWiki's own CLI; `codeatlas wiki|link|workspace` forward to it.
 */
import * as crypto from 'crypto';
import * as path from 'path';
import * as store from '../main/store.js';
import * as workspaces from '../main/workspaces.js';
import * as ow from '../main/openwiki.js';
import { spawn } from 'child_process';
import { indexFolder, type WorkspaceMode } from '../main/indexer/workspace.js';
import { exportParseCache, importParseCache } from '../main/indexer/project.js';
import { appVersion } from '../main/paths.js';
import { loadScope, search, describe, resolveId, impact, impactMarkdown, ScopeError } from './query.js';
import { serve } from './mcp.js';
import * as fs from 'fs';
import * as ast from './ast.js';
import type { DocsMode } from '../main/rules.js';

const HELP = `codeatlas ${appVersion()} — code graph (ast-grep) for humans and agents

Usage: codeatlas <command> [options]

Index
  sync [dir]                 Index the repo (or folder of projects) into the user cache;
                             no-op when nothing changed
      --force                Rebuild even if unchanged
      --mode <m>             auto (default) | single | multi  (separately built sub-projects)
      --docs <m>             on (default) | public | off   missing-docs findings
      --hidden               Include dotfiles and dot-folders
  watch [dir]                Sync on every file change (debounced)
  index [dir] [--out f]      Write a portable index JSON (for "Load index…" in the app; .gz = compressed)
  cache export|import <f> [dir]  Share the parse cache (e.g. built in CI for main): imported, only changed files are parsed

Wiki & workspaces (OpenWiki CLI: https://github.com/langchain-ai/openwiki)
  wiki [openwiki args…]      Run openwiki, e.g. \`codeatlas wiki --update\`
  link [dir]                 openwiki link — create / edit workspaces of repositories
  workspace list             OpenWiki workspaces and whether their code graph is built
  workspace build <name> [--sync]   Merge + cross-link the member repos' code graphs
  workspace use|current|clear …     Forwarded to openwiki

Query (scope: this repo, its OpenWiki workspace, or the active one)
  search <words…> [--kind k] [--limit n] [--tests] [--workspace n] [--json]
  read <id|name> [--workspace n] [--json]
  impact <id|name> [--depth n] [--workspace n] [--json]

Structural search & rules (ast-grep; scope: this repo)
  grep <pattern> [--lang l] [--path p] [--limit n] [--json]
                             e.g. codeatlas grep 'fetch($URL, $$$)' --lang ts
      --rule <file.yml>      Use a full ast-grep rule instead of a pattern
  rewrite <pattern> --to <template> [--lang l] [--path p] [--apply]
                             Preview (default) or apply a structural rewrite; $VARS carry over
  scan [--rule id] [--category docs] [--severity s] [--path p] [--docs on|public|off]
                             Findings of all rules (bundled docs rules + codeatlas/rules/);
                             exits 1 when error-severity findings exist
  findings [same filters]    Findings stored with the last sync
  docs-check [--base rev]    Did the docs of changed code change too? (uncommitted changes vs HEAD)
  behaviour-check [repo]     Are the behaviour docs (openwiki/behaviour: business logic, terms, C4, EARS, app flows)
                             complete? (--json; exit 1 when a part is missing or incomplete)
  ai-context [repo] [--write]  Print (or write) the Code Atlas section of AGENTS.md / CLAUDE.md / GEMINI.md / Copilot
  design [folder]            Architecture health: cycles, layers, coupling, hotspots, patterns (exit 1 on layer violations)
  discover [folder]          Rules and limits that fit the repository: stack, calibrated limits, conventions, rules its docs
                             state, commit style, standards packs (--json; nothing is written)
  discover --check           CI: do the last commit messages follow codeatlas/rules.yml commitMessage? (--commits N, exit 1 if not)
                             Exits 1 when docs are required
  rules [id]                 Rules that produce findings (default, project, built-in; overrides and turned-off rules)
  init-rules [dir]           Create codeatlas/rules/example.yml
  test-rule <file.yml> <snippet-file> [--lang l]   Run a rule against a snippet
  tree <snippet-file> --lang l                      Print the syntax tree (for writing rules)

  mcp [--mode plan|auto]     Serve the agent tools (atlas_*, codeatlas_*), skills and rule packs over MCP stdio;
                             plan (default) is read-only, auto adds edits
  mcp --http [--port 7333] [--host 127.0.0.1]
                             The same over Streamable HTTP at /mcp; clients send "Authorization: Bearer <token>"
                             (CODEATLAS_MCP_TOKEN, or a token saved once in the user cache)

Remote sessions (a server runs agents in git worktrees; IDEs and CLIs review and apply their changes)
  serve [--root dir] [--port 7420] [--host 127.0.0.1] [--webhooks]
                             Serve this repository: prints the URL and a one-time pairing token (type "pair" for
                             another, "clients", "revoke <id>", "tasks"); MCP at /mcp behind the same session tokens;
                             --webhooks: signed GitHub / Linear / Jira webhooks at /hooks/<provider> start Plan tasks
                             (config: ~/.config/codeatlas/serve/serve.yml; secrets from the env variables it names)
  sessions attach <url> [--name n]   Pair (pairing token from CODEATLAS_PAIRING_TOKEN or stdin)
  sessions list | start "<prompt>" [--mode plan|auto] | diff|apply|revert|stop|remove|proposal|reviewed <task>
           | clients | detach   [--remote <url>]   apply / revert change this checkout (git apply, 3-way)

Global: --cwd <dir>   run as if started in <dir>
`;

/** Parsed command-line arguments. */
interface Args { _: string[]; flags: Record<string, string | boolean> }

/** Split argv into positional arguments and flags (valued flags include --port and --host for `mcp --http` and `serve`, --root and --remote). */
function parse(argv: string[]): Args {
  const res: Args = { _: [], flags: {} };
  const valued = new Set(['port', 'host', 'root', 'remote', 'out', 'mode', 'name', 'kind', 'limit', 'workspace', 'depth', 'cwd', 'lang', 'path', 'rule', 'to', 'category', 'severity', 'docs', 'base']);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--no-')) res.flags[a.slice(5)] = false;
    else if (a.startsWith('--')) {
      const [k, v] = a.slice(2).split('=');
      if (v !== undefined) res.flags[k] = v;
      else if (valued.has(k) && i + 1 < argv.length) res.flags[k] = argv[++i];
      else res.flags[k] = true;
    } else res._.push(a);
  }
  return res;
}

/** Print a progress line to stderr. */
const log = (m: string) => process.stderr.write(`· ${m}\n`);
/** A flag value if it is a string, else undefined. */
const str = (v: string | boolean | undefined) => (typeof v === 'string' ? v : undefined);

/** Run the command given on the command line (sync, scan, rules, design, docs-check, behaviour-check, ai-context, wiki, mcp, …) and return its exit code. Includes `cache export|import` (a portable parse cache, e.g. from CI) and `index --out x.gz`. `design` also prints the code-health report. `discover` lists what fits the repository; `discover --check` checks commit messages for CI. `mcp` serves MCP over stdio, or over HTTP with `--http` (bearer token), in plan or auto mode. `serve` serves the repository to remote clients; `sessions` is the client side. */
async function main(): Promise<number> {
  const { _: pos, flags } = parse(process.argv.slice(2));
  const cmd = pos.shift() || 'help';
  const cwd = path.resolve(str(flags.cwd) || process.cwd());
  const dirArg = () => path.resolve(cwd, pos[0] || '.');
  const mode = (str(flags.mode) || 'auto') as WorkspaceMode;
  const json = !!flags.json;
  const print = (v: unknown, md?: string) => process.stdout.write(json || md === undefined ? JSON.stringify(v, null, 2) + '\n' : md);

  switch (cmd) {
    case 'help': case '--help': case '-h':
      process.stdout.write(HELP);
      return 0;
    case 'version': case '--version': case '-v':
      process.stdout.write(appVersion() + '\n');
      return 0;

    case 'sync': {
      const res = await store.sync(dirArg(), { force: !!flags.force, workspaceMode: mode, docs: (str(flags.docs) || 'on') as DocsMode, showHidden: !!flags.hidden, onProgress: log });
      const c = res.index && res.index.meta.counts;
      print({ changed: res.changed, reason: res.reason, index: store.paths(dirArg()).index, counts: c },
        `${res.changed ? `synced (${res.reason})` : 'up to date'}${c ? ` · ${c.files} files, ${c.symbols} symbols, ${c.edges} links, ${(res.index!.findings || []).length} findings` : ''}\n`);
      return 0;
    }
    case 'watch': {
      const dir = dirArg();
      log(`watching ${dir} (Ctrl+C to stop)`);
      await store.sync(dir, { workspaceMode: mode, showHidden: !!flags.hidden, onProgress: log });
      store.watch(dir, { workspaceMode: mode, showHidden: !!flags.hidden, onProgress: log }, (err, res) => {
        if (err) log(`sync failed: ${err.message}`);
        else if (res && res.changed) log(`synced (${res.reason})`);
      });
      await new Promise(() => undefined);
      return 0;
    }
    case 'index': {
      const dir = dirArg();
      const out = path.resolve(cwd, str(flags.out) || path.join(dir, 'codeatlas.index.json'));
      const index = await indexFolder(dir, { workspaceMode: mode, showHidden: !!flags.hidden, onProgress: log });
      // Portable: store the root relative to the output file.
      if (index.meta.root) index.meta.root = path.relative(path.dirname(out), index.meta.root) || '.';
      if (process.env.CODEATLAS_FIXED_TIME) index.meta.generatedAt = process.env.CODEATLAS_FIXED_TIME;
      if (/\.gz$/.test(out)) store.writeIndex(out, index); else store.writeJSON(out, index);
      log(`wrote ${out}`);
      return 0;
    }
    case 'cache': {
      // Share the parse cache, e.g. CI builds it for main and contributors import it: only their changes are parsed.
      const sub = pos[0], file = pos[1];
      const dir = pos[2] ? path.resolve(cwd, pos[2]) : workspaces.findRepoRoot(cwd);
      if ((sub !== 'export' && sub !== 'import') || !file) { process.stderr.write('usage: codeatlas cache export|import <file.gz> [dir]\n'); return 2; }
      if (sub === 'export') {
        await store.sync(dir, { workspaceMode: 'single', onProgress: log });
        fs.writeFileSync(path.resolve(cwd, file), exportParseCache(dir));
        log(`wrote ${path.resolve(cwd, file)}`);
      } else {
        const n = importParseCache(dir, fs.readFileSync(path.resolve(cwd, file)));
        log(`imported the parse cache of ${n} files for ${dir} — the next index parses only files that differ`);
      }
      return 0;
    }
    case 'wiki':
      return forward(process.argv.slice(3).filter((a) => a !== '--cwd' && a !== str(flags.cwd)), cwd);
    case 'link':
      return forward(['link', ...pos], cwd);
    case 'workspace': {
      const sub = pos[0] || 'list';
      if (sub === 'list') {
        const list = workspaces.list();
        print(list, list.length ? list.map((w) => `${w.name}  (${w.repos.length} repos${w.indexed ? '' : ', graph not built'}${w.missing ? `, ${w.missing} missing` : ''})\n${w.repos.map((r) => '      ' + r).join('\n')}`).join('\n') + '\n'
          : 'no OpenWiki workspaces — create one with `codeatlas link` (openwiki link)\n');
        return 0;
      }
      if (sub === 'build') {
        const name = pos[1];
        if (!name) { log('which workspace? `codeatlas workspace build <name>`'); return 1; }
        const res = await workspaces.buildWorkspace(name, { sync: !!flags.sync, onProgress: log });
        print({ dir: res.dir, links: res.index.meta.links }, `built ${res.dir}\n`);
        return 0;
      }
      return forward(['workspace', ...pos], cwd);
    }

    case 'search': {
      const { model, scope } = await loadScope(cwd, str(flags.workspace));
      const hits = search(model, pos.join(' '), { limit: Number(flags.limit) || 20, kind: str(flags.kind), includeTests: !!flags.tests });
      print({ scope, results: hits }, hits.length
        ? hits.map((h) => `${h.kind.padEnd(10)} ${h.id}\n           ${h.location}${h.summary ? ' — ' + h.summary : ''}${h.routes ? ' [' + h.routes.join(', ') + ']' : ''}`).join('\n') + `\n(${scope})\n`
        : `no matches (${scope})\n`);
      return hits.length ? 0 : 1;
    }
    case 'read': {
      const { model } = await loadScope(cwd, str(flags.workspace));
      const r = resolveId(model, pos.join(' '));
      if (!r.id) { print({ candidates: r.candidates }, `ambiguous or unknown; candidates:\n${(r.candidates || []).map((c) => '  ' + c).join('\n')}\n`); return 1; }
      print({ id: r.id, node: model.get(r.id) }, describe(model, r.id));
      return 0;
    }
    case 'impact': {
      const { model } = await loadScope(cwd, str(flags.workspace));
      const r = resolveId(model, pos.join(' '));
      if (!r.id) { print({ candidates: r.candidates }, `ambiguous or unknown; candidates:\n${(r.candidates || []).map((c) => '  ' + c).join('\n')}\n`); return 1; }
      const s = impact(model, r.id, Number(flags.depth) || 3);
      print(s, impactMarkdown(s));
      return 0;
    }
    case 'grep': case 'rewrite': {
      const root = workspaces.findRepoRoot(cwd);
      const rewrite = cmd === 'rewrite';
      if (rewrite && typeof flags.to !== 'string') { log('rewrite needs --to <template>'); return 2; }
      const ruleFile = str(flags.rule);
      const res = await ast.grep(root, {
        pattern: ruleFile ? undefined : pos.join(' '), rule: ruleFile ? fs.readFileSync(path.resolve(cwd, ruleFile), 'utf8') : undefined,
        lang: str(flags.lang), rewrite: rewrite ? str(flags.to) : undefined, paths: str(flags.path) ? [str(flags.path)!] : undefined, limit: Number(flags.limit) || undefined,
      }, rewrite && !!flags.apply);
      print(res, ast.matchesMarkdown(res, root, rewrite) + (rewrite ? (flags.apply ? `applied to ${(res.rewrites || []).length} files\n` : 'preview only — add --apply to write\n') : ''));
      return res.matches.length ? 0 : 1;
    }
    case 'scan': case 'findings': {
      const root = workspaces.findRepoRoot(cwd);
      const r = await ast.findings(root, { rule: str(flags.rule), category: str(flags.category), severity: str(flags.severity), path: str(flags.path),
        limit: Number(flags.limit) || undefined, fresh: cmd === 'scan' || !!flags.fresh, docs: (str(flags.docs) || 'on') as DocsMode });
      print(r, ast.findingsMarkdown(r));
      return r.findings.some((f) => f.severity === 'error') ? 1 : 0;
    }
    case 'rules': {
      const { listRules, rulesMarkdown } = await import('../main/ruleset.js');
      const list = listRules(workspaces.findRepoRoot(cwd), undefined, (str(flags.docs) || 'on') as DocsMode);
      const id = pos[0];
      print(id ? list.filter((r) => r.id === id) : list, rulesMarkdown(list, id));
      return id && !list.some((r) => r.id === id) ? 1 : 0;
    }
    case 'design': {
      const { analyzeDesign, designMarkdown } = await import('../shared/design.js');
      const { index } = await loadScope(cwd, str(flags.workspace), { build: true });
      const r = index.design || analyzeDesign(index);
      const { healthMarkdown } = await import('../shared/health.js');
      print(r, designMarkdown(r, pos[0] || null) + (pos[0] ? '' : healthMarkdown(index.health)) + '\n');
      return r.violations.length ? 1 : 0;
    }
    case 'discover': {
      const root = pos[0] ? path.resolve(cwd, pos[0]) : workspaces.findRepoRoot(cwd);
      if (flags.check) {
        const { loadRuleConfig } = await import('../main/ruleset.js');
        const { readCommits } = await import('../main/discover/commits.js');
        const cm = loadRuleConfig(root).commitMessage;
        if (!cm) { process.stdout.write('No commit-message convention in codeatlas/rules.yml (adopt one from Discover).\n'); return 0; }
        const re = new RegExp(cm.pattern);
        const commits = readCommits(root, 1200, Math.max(1, Number(str(flags.commits)) || 1));
        const bad = commits.filter((c) => !re.test(c.subject));
        print({ convention: cm, checked: commits.length, bad: bad.map((c) => ({ sha: c.sha, subject: c.subject })) },
          `${bad.length ? bad.map((c) => `✗ ${c.sha.slice(0, 8)} ${c.subject}`).join('\n') + '\n' : ''}${commits.length - bad.length} of ${commits.length} commit message(s) follow "${cm.name || cm.pattern}"${cm.example ? ` (e.g. "${cm.example}")` : ''}.\n`);
        return bad.length ? 1 : 0;
      }
      const { discoverAll } = await import('../main/discover/index.js');
      const { discoveryMarkdown } = await import('../shared/discover.js');
      const { index } = await store.sync(root); // current: limits are calibrated on today's code
      if (!index) { process.stderr.write(`Could not index ${root}\n`); return 2; }
      const res = await discoverAll(root, index, { stateDir: path.join(store.cacheBase(), 'state') });
      print(res, discoveryMarkdown(res) + '\n');
      return 0;
    }
    case 'docs-check': {
      const { checkChanges, formatDocsCheck } = await import('../main/docscheck.js');
      const r = await checkChanges(workspaces.findRepoRoot(cwd), { git: str(flags.base) || 'HEAD' });
      print(r, formatDocsCheck(r));
      return r.counts['docs-required'] ? 1 : 0;
    }
    case 'behaviour-check': case 'behavior-check': {
      const { behaviourStatus } = await import('../main/openwiki.js');
      const r = behaviourStatus(workspaces.findRepoRoot(dirArg()));
      const mark = { ok: '✓', incomplete: '!', missing: '✗' } as const;
      print(r, `Behaviour docs (${r.dir}, ${r.files} file(s))\n${r.items.map((i) => `  ${mark[i.status]} ${i.label.padEnd(26)} ${i.detail}`).join('\n')}\n`);
      return r.items.some((i) => i.status !== 'ok') ? 1 : 0;
    }
    case 'ai-context': {
      const ow = await import('../main/openwiki.js');
      const root = workspaces.findRepoRoot(dirArg());
      if (flags.write) { const r = ow.writeAiContext(root); print(r, r.map((x) => `${x.action.padEnd(9)} ${x.file}`).join('\n') + '\n'); return 0; }
      const { agentsBlock } = await import('../shared/behaviour.js');
      const st = ow.aiContextStatus(root);
      print({ files: st, block: agentsBlock() }, `${st.map((f) => `${f.state.padEnd(9)} ${f.file}`).join('\n')}\n\n${agentsBlock()}\n`);
      return st.some((f) => f.file === 'AGENTS.md' && f.state !== 'current') ? 1 : 0;
    }
    case 'init-rules': {
      const r = ast.initRules(dirArg());
      print(r, r.created.length ? `created ${r.created.join(', ')}\n` : `${r.dir} already has example.yml\n`);
      return 0;
    }
    case 'test-rule': {
      if (pos.length < 2) { log('test-rule <rule.yml> <snippet-file>'); return 2; }
      const rule = fs.readFileSync(path.resolve(cwd, pos[0]), 'utf8');
      const snippet = fs.readFileSync(path.resolve(cwd, pos[1]), 'utf8');
      const lang = str(flags.lang) || (/^language:\s*(\S+)/m.exec(rule) || [])[1] || path.extname(pos[1]).slice(1);
      const r = ast.testRule(lang, snippet, { rule });
      print(r, r.matches.map((m) => `${m.line}: ${m.text.split('\n')[0]}${m.replacement != null ? `  →  ${m.replacement.split('\n')[0]}` : ''}`).join('\n') + `\n(${r.matches.length} matches)\n`);
      return r.matches.length ? 0 : 1;
    }
    case 'tree': {
      if (!pos[0] || !str(flags.lang)) { log('tree <snippet-file> --lang <language>'); return 2; }
      process.stdout.write(ast.syntaxTree(str(flags.lang)!, fs.readFileSync(path.resolve(cwd, pos[0]), 'utf8')) + '\n');
      return 0;
    }
    case 'mcp': {
      const mcpMode = str(flags.mode) === 'auto' ? 'auto' : 'plan';
      if (!flags.http) { await serve(cwd, mcpMode); return 0; }
      const { createMcpServer } = await import('./mcpserver.js');
      const { serveHttp } = await import('./http-mcp.js');
      const token = mcpToken();
      const srv = await serveHttp(createMcpServer({ root: workspaces.findRepoRoot(cwd), mode: mcpMode }), { host: str(flags.host) || '127.0.0.1', port: Number(str(flags.port)) || 7333, token: token.value });
      const a = srv.address() as { address: string; port: number };
      log(`MCP (${mcpMode} mode) at http://${a.address.includes(':') ? `[${a.address}]` : a.address}:${a.port}/mcp`);
      log(token.file ? `send "Authorization: Bearer <token>"; the token is in ${token.file}` : 'send "Authorization: Bearer $CODEATLAS_MCP_TOKEN"');
      await new Promise<void>((resolve) => { process.once('SIGINT', () => { srv.close(); resolve(); }); process.once('SIGTERM', () => { srv.close(); resolve(); }); });
      return 0;
    }
    case 'serve':
      return (await import('./sessions-cli.js')).runServe(flags, cwd);
    case 'sessions':
      return (await import('./sessions-cli.js')).runSessions(pos, flags, cwd, json);
    default:
      process.stderr.write(`unknown command "${cmd}"\n\n${HELP}`);
      return 2;
  }
}

/** The HTTP MCP token: CODEATLAS_MCP_TOKEN, else one generated once and kept in the user cache (owner-only file). */
function mcpToken(): { value: string; file?: string } {
  if (process.env.CODEATLAS_MCP_TOKEN) return { value: process.env.CODEATLAS_MCP_TOKEN };
  const file = path.join(store.cacheBase(), 'mcp-token');
  try { const v = fs.readFileSync(file, 'utf8').trim(); if (v) return { value: v, file }; } catch { /* first run */ }
  const value = crypto.randomBytes(32).toString('base64url');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, value + '\n', { mode: 0o600 });
  return { value, file };
}

/** Run the OpenWiki CLI with inherited stdio (interactive commands work). */
async function forward(args: string[], cwd: string): Promise<number> {
  const c = await ow.command(args);
  return new Promise((resolve) => {
    const child = spawn(c.file, c.args, { cwd, stdio: 'inherit', env: ow.childEnv({ OPENWIKI_TELEMETRY_DISABLED: process.env.OPENWIKI_TELEMETRY_DISABLED || '1' }) });
    child.on('error', (e) => { log(e.message); resolve(1); });
    child.on('close', (code) => resolve(code == null ? 1 : code));
  });
}

main().then((code) => { if (code) process.exitCode = code; }, (e: Error) => {
  process.stderr.write(`${e instanceof ScopeError ? `${e.message} (${e.code})` : e.stack || e.message}\n`);
  process.exitCode = 1;
});

