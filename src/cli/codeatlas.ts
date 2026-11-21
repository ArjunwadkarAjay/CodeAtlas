#!/usr/bin/env node
/*
 * codeatlas — command-line companion of the Code Atlas app.
 *
 * Keeps a repository's code graph + generated wiki in sync (for agents),
 * links repositories into workspaces and answers search / read / impact
 * queries, also as an MCP server.
 */
import * as path from 'path';
import * as store from '../main/store.js';
import * as registry from '../main/registry.js';
import { indexFolder, type WorkspaceMode } from '../main/indexer/workspace.js';
import { appVersion } from '../main/paths.js';
import { loadScope, search, describe, resolveId, impact, impactMarkdown, ScopeError } from './query.js';
import { serve } from './mcp.js';
import * as fs from 'fs';
import * as ast from './ast.js';
import type { DocsMode } from '../main/rules.js';

const HELP = `codeatlas ${appVersion()} — code graph (ast-grep) + generated wiki for humans and agents

Usage: codeatlas <command> [options]

Index & sync
  sync [dir]                 Index the repo (or workspace folder) and update codeatlas/ wiki,
                             AGENTS.md pointer. No-op when nothing changed.
      --force                Rebuild even if unchanged
      --no-wiki              Only update the index
      --agents <mode>        auto (default) | always | existing | never
      --mode <m>             auto (default) | single | multi  (separately built sub-projects)
  watch [dir]                Sync on every file change (debounced)
  index [dir] [--out f]      Write a portable index JSON (for "Load index…" in the app)
  wiki [dir]                 Regenerate the wiki from the stored index
  agents [dir]               Insert / refresh the AGENTS.md (and existing CLAUDE.md) pointer block

Workspaces (repos keep their own wiki; a workspace links them)
  link [dirs…] [--name n]    Register repos (or folders of repos) in a workspace
  workspace list             List workspaces (* = active)
  workspace use <name>       Set the active workspace
  workspace current | clear
  workspace build <name> [--sync]   Merge + cross-link the repos' indexes and write the workspace wiki
  workspace remove <name> [repo]

Query (scope: this repo, its workspace, or the active one)
  search <words…> [--kind k] [--limit n] [--tests] [--workspace n] [--json]
  read <id|name> [--workspace n] [--json]
  impact <id|name> [--depth n] [--workspace n] [--json]
Structural search & rules (ast-grep; scope: this repo)
  grep <pattern> [--lang l] [--path p] [--limit n] [--json]
                             e.g. codeatlas grep 'fetch($URL, $$$)' --lang ts
      --rule <file.yml>      Use a full ast-grep rule instead of a pattern
  rewrite <pattern> --to <template> [--lang l] [--path p] [--apply]
                             Preview (default) or apply a structural rewrite; $VARS carry over
  scan [--rule id] [--category docs] [--severity s] [--path p] [--docs on|public|off] [--fresh]
                             Findings of all rules (bundled docs rules + codeatlas/rules/);
                             exits 1 when error-severity findings exist
  init-rules [dir]           Create codeatlas/rules/example.yml
  test-rule <file.yml> <snippet-file> [--lang l]   Run a rule against a snippet
  tree <snippet-file> --lang l                      Print the syntax tree (for writing rules)
  mcp                        Serve codeatlas_search / _read / _impact / _wiki over stdio (MCP)

Global: --cwd <dir>   run as if started in <dir>
`;

interface Args { _: string[]; flags: Record<string, string | boolean> }

function parse(argv: string[]): Args {
  const res: Args = { _: [], flags: {} };
  const valued = new Set(['out', 'agents', 'mode', 'name', 'kind', 'limit', 'workspace', 'depth', 'cwd', 'lang', 'path', 'rule', 'to', 'category', 'severity', 'docs']);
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

const log = (m: string) => process.stderr.write(`· ${m}\n`);
const str = (v: string | boolean | undefined) => (typeof v === 'string' ? v : undefined);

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
      const res = await store.sync(dirArg(), {
        force: !!flags.force, wiki: flags.wiki !== false, workspaceMode: mode,
        agents: (str(flags.agents) || 'auto') as store.AgentsMode, onProgress: log,
      });
      print({ changed: res.changed, reason: res.reason, wiki: res.wiki, agents: res.agents },
        `${res.changed ? `synced (${res.reason})` : 'up to date'}${res.wiki ? ` · wiki: ${res.wiki.written.length} pages updated, ${res.wiki.removed.length} removed` : ''}${res.agents.length ? ` · ${res.agents.join(', ')} updated` : ''}\n`);
      return 0;
    }
    case 'watch': {
      const dir = dirArg();
      log(`watching ${dir} (Ctrl+C to stop)`);
      await store.sync(dir, { workspaceMode: mode, onProgress: log });
      store.watch(dir, { workspaceMode: mode, onProgress: log }, (err, res) => {
        if (err) log(`sync failed: ${err.message}`);
        else if (res && res.changed) log(`synced (${res.reason})${res.wiki ? `, ${res.wiki.written.length} pages updated` : ''}`);
      });
      await new Promise(() => undefined);
      return 0;
    }
    case 'index': {
      const dir = dirArg();
      const out = path.resolve(cwd, str(flags.out) || path.join(dir, store.DIR, '.cache', 'index.json'));
      const index = await indexFolder(dir, { workspaceMode: mode, onProgress: log });
      // Portable: store the root relative to the output file.
      if (index.meta.root) index.meta.root = path.relative(path.dirname(out), index.meta.root) || '.';
      if (process.env.CODEATLAS_FIXED_TIME) index.meta.generatedAt = process.env.CODEATLAS_FIXED_TIME;
      store.writeJSON(out, index);
      log(`wrote ${out}`);
      return 0;
    }
    case 'wiki': {
      const dir = dirArg();
      const index = store.loadIndex(dir);
      if (!index) { log('no index — run `codeatlas sync` first'); return 1; }
      const res = store.writeWiki(store.paths(dir).dir, index);
      print(res, `wiki: ${res.written.length} pages updated, ${res.removed.length} removed, ${res.total} total\n`);
      return 0;
    }
    case 'agents': {
      const dir = dirArg();
      const changed = store.updateAgentFiles(dir, store.loadIndex(dir), (str(flags.agents) || 'auto') as store.AgentsMode);
      print(changed, changed.length ? `updated ${changed.join(', ')}\n` : 'already up to date\n');
      return 0;
    }

    case 'link': {
      const res = await registry.link(pos.length ? pos.map((d) => path.resolve(cwd, d)) : [cwd], { name: str(flags.name) });
      print(res, `workspace "${res.name}": ${res.repos.length} repos\n${res.repos.map((r) => '  ' + r).join('\n')}\nNext: codeatlas workspace build ${res.name}\n`);
      return 0;
    }
    case 'workspace': {
      const sub = pos.shift() || 'list';
      if (sub === 'list') {
        const list = registry.list();
        print(list, list.length ? list.map((w) => `${w.active ? '*' : ' '} ${w.name}  (${w.repos.length} repos${w.indexed ? '' : ', not built'})\n${w.repos.map((r) => '      ' + r).join('\n')}`).join('\n') + '\n' : 'no workspaces — use `codeatlas link <dirs…>`\n');
      } else if (sub === 'use') {
        registry.use(pos[0]);
        print({ active: pos[0] }, `active workspace: ${pos[0]}\n`);
      } else if (sub === 'current') {
        const c = registry.current();
        print({ active: c }, `${c || '(none)'}\n`);
      } else if (sub === 'clear') {
        registry.clear();
        print({ active: null }, 'active workspace cleared\n');
      } else if (sub === 'build') {
        const name = pos[0] || registry.current();
        if (!name) { log('which workspace? `codeatlas workspace build <name>`'); return 1; }
        const res = await registry.buildWorkspace(name, { sync: !!flags.sync, onProgress: log });
        print({ dir: res.dir, wiki: res.wiki, links: res.index.meta.links }, `built ${res.dir}\n`);
      } else if (sub === 'remove') {
        registry.unlink(pos[0], pos[1]);
        print({ removed: pos[1] || pos[0] }, 'removed\n');
      } else { process.stdout.write(HELP); return 2; }
      return 0;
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
      const root = registry.findRepoRoot(cwd);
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
      const root = registry.findRepoRoot(cwd);
      const r = await ast.findings(root, { rule: str(flags.rule), category: str(flags.category), severity: str(flags.severity), path: str(flags.path),
        limit: Number(flags.limit) || undefined, fresh: cmd === 'scan' || !!flags.fresh, docs: (str(flags.docs) || 'on') as DocsMode });
      print(r, ast.findingsMarkdown(r));
      return r.findings.some((f) => f.severity === 'error') ? 1 : 0;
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
    case 'mcp':
      await serve(cwd);
      return 0;
    default:
      process.stderr.write(`unknown command "${cmd}"\n\n${HELP}`);
      return 2;
  }
}

main().then((code) => { if (code) process.exitCode = code; }, (e: Error) => {
  process.stderr.write(`${e instanceof ScopeError ? `${e.message} (${e.code})` : e.stack || e.message}\n`);
  process.exitCode = 1;
});

