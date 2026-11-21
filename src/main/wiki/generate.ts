/*
 * Code Atlas wiki — a deterministic, agent-oriented Markdown wiki generated
 * from the code graph (no LLM involved), modelled on LangChain OpenWiki's
 * layout:
 *
 *   codeatlas/
 *     index.md          OKF-style root index (okf_version, project map, stats)
 *     quickstart.md     where an agent should start: entry points, routes, tests, commands
 *     services.md       cross-project links (HTTP / topics / packages), incl. ambiguous ones
 *     log.md            append-only sync log (written by store.ts)
 *     code/<dir>.md     one page per directory that holds source files
 *     .page-manifest.json  page → body hash + timestamp (incremental regeneration)
 *     .last-update.json    refreshed on every sync check, even no-ops
 *
 * Every page has YAML front matter with a non-empty `type`, `generated`
 * {by, at}, `sources` and `status`; code is cited as repo://path#Lx-Ly.
 */
import * as crypto from 'crypto';
import * as path from 'path';
import * as M from '../../shared/model.js';
import type { CodeAtlasIndex, DocInfo, IndexEdge, IndexNode } from '../../shared/types.js';

export const WIKI_VERSION = '1';

export interface WikiPage { type: string; title: string; sources: string[]; body: string; extra?: Record<string, string> }
export interface PageManifest { version: string; generator: string; pages: Record<string, { hash: string; at: string; sources: number }> }

const sha = (s: string) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 16);
const yamlStr = (s: unknown) => JSON.stringify(String(s));

type FmValue = string | number | boolean | string[] | Record<string, string | undefined> | undefined | null;

export function frontMatter(fm: Record<string, FmValue>): string {
  const lines = ['---'];
  for (const [k, v] of Object.entries(fm)) {
    if (v == null) continue;
    if (Array.isArray(v)) {
      if (!v.length) { lines.push(`${k}: []`); continue; }
      lines.push(`${k}:`);
      for (const x of v) lines.push(`  - ${yamlStr(x)}`);
    } else if (typeof v === 'object') {
      lines.push(`${k}:`);
      for (const [a, b] of Object.entries(v)) if (b != null) lines.push(`  ${a}: ${yamlStr(b)}`);
    } else lines.push(`${k}: ${typeof v === 'number' || typeof v === 'boolean' ? v : yamlStr(v)}`);
  }
  lines.push('---', '');
  return lines.join('\n');
}

/** GitHub-style heading anchor. */
export function anchor(s: string): string {
  return String(s).toLowerCase().trim().replace(/[^\w\s-]/g, '').replace(/\s+/g, '-');
}

const mdEsc = (s: unknown) => String(s == null ? '' : s).replace(/\|/g, '\\|').replace(/\n+/g, ' ');

export function cite(n: IndexNode): string {
  if (!n.path) return '';
  if (n.kind === 'file') return `repo://${n.path}`;
  return `repo://${n.path}#L${n.line || 1}${n.endLine && n.endLine !== n.line ? '-L' + n.endLine : ''}`;
}

const qualName = (n: IndexNode) => (n.id.includes('::') ? n.id.slice(n.id.indexOf('::') + 2) : n.name);

const REL_OUT: Record<string, string> = {
  calls: 'Calls', renders: 'Renders', instantiates: 'Instantiates', injects: 'Injects', extends: 'Extends', implements: 'Implements',
  overrides: 'Overrides', uses_type: 'Uses types', reads: 'Reads', writes: 'Writes', throws: 'Throws', decorated_by: 'Decorated by',
  uses: 'Uses', imports: 'Imports', exports: 'Re-exports', depends_on: 'Depends on', http_calls: 'HTTP calls', messages: 'Publishes to', tested_by: 'Tested by',
};
const REL_IN: Record<string, string> = {
  calls: 'Called by', renders: 'Rendered by', instantiates: 'Instantiated by', injects: 'Injected into', extends: 'Extended by',
  implements: 'Implemented by', overrides: 'Overridden by', uses_type: 'Type used by', reads: 'Read by', writes: 'Written by', throws: 'Thrown by',
  decorated_by: 'Decorates', uses: 'Used by', imports: 'Imported by', exports: 'Re-exported by', depends_on: 'Depended on by',
  http_calls: 'HTTP callers', messages: 'Consumed from',
};

function docText(doc: DocInfo | undefined, maxPara: number): string {
  if (!doc) return '';
  const parts: string[] = [];
  if (doc.description) parts.push(doc.description.split(/\n\s*\n/).slice(0, maxPara).join('\n\n'));
  const rows: string[] = [];
  for (const p of doc.params || []) rows.push(`- \`${p.name}\` — ${p.description}`);
  for (const r of doc.returns || []) rows.push(`- **returns** ${r.name ? '`' + r.name + '` ' : ''}${r.description}`);
  for (const t of doc.throws || []) rows.push(`- **throws** \`${t.name}\` ${t.description}`);
  if (rows.length) parts.push(rows.join('\n'));
  return parts.join('\n\n');
}

/** Build all wiki pages for an index. */
export function buildPages(index: CodeAtlasIndex): Map<string, WikiPage> {
  const model = M.createModel(index);
  const pages = new Map<string, WikiPage>();
  const meta = index.meta || {};

  const pagePathForDir = (dir: string) => `code/${dir || '_root'}.md`;
  const fileNodes = [...model.nodes.values()].filter((n) => n.kind === 'file' && n.status !== 'added');
  const dirsWithFiles = new Map<string, IndexNode[]>();
  for (const f of fileNodes) {
    const d = f.parent || '';
    if (!dirsWithFiles.has(d)) dirsWithFiles.set(d, []);
    dirsWithFiles.get(d)!.push(f);
  }

  // Anchors: one per file and per symbol, unique per page.
  const anchorOf = new Map<string, string>(); // node id → `${page}#${anchor}`
  const usedAnchors = new Map<string, Set<string>>();
  const claimAnchor = (page: string, base: string) => {
    if (!usedAnchors.has(page)) usedAnchors.set(page, new Set());
    const used = usedAnchors.get(page)!;
    let a = anchor(base) || 'section';
    for (let k = 2; used.has(a); k++) a = `${anchor(base)}-${k}`;
    used.add(a);
    return a;
  };
  const headingFor = (n: IndexNode) => (n.kind === 'file' ? n.name : `${n.kind} ${qualName(n)}`);
  for (const [dir, files] of dirsWithFiles) {
    const page = pagePathForDir(dir);
    for (const f of files) {
      anchorOf.set(f.id, `${page}#${claimAnchor(page, headingFor(f))}`);
      for (const s of model.descendants(f.id)) anchorOf.set(s, `${page}#${claimAnchor(page, headingFor(model.get(s)!))}`);
    }
  }
  const link = (fromPage: string, id: string, label?: string) => {
    const target = anchorOf.get(id);
    const n = model.get(id);
    const text = label || (n ? qualName(n) : id);
    if (!target) return `\`${text}\``;
    const [tp, ta] = target.split('#');
    let rel = path.posix.relative(path.posix.dirname(fromPage), tp);
    if (!rel.startsWith('.')) rel = './' + rel;
    if (tp === fromPage) rel = '';
    return `[${text}](${rel}#${ta})`;
  };

  const relLines = (page: string, id: string): string[] => {
    const out: string[] = [];
    const group = (edges: IndexEdge[], pick: (e: IndexEdge) => string, labels: Record<string, string>) => {
      const by = new Map<string, Map<string, { count: number; conf: string; detail?: string }>>();
      for (const e of edges) {
        if (e.relation === 'member' || e.status === 'removed' || !labels[e.relation]) continue;
        if (!by.has(e.relation)) by.set(e.relation, new Map());
        const other = pick(e);
        const prev = by.get(e.relation)!.get(other);
        by.get(e.relation)!.set(other, { count: (prev ? prev.count : 0) + (e.count || 1), conf: e.confidence, detail: e.detail });
      }
      for (const [rel, m] of by) {
        const items = [...m].sort((a, b) => b[1].count - a[1].count).slice(0, 15)
          .map(([oid, v]) => `${link(page, oid)}${v.detail ? ` (${v.detail})` : ''}${v.conf === 'ambiguous' ? ' _(ambiguous)_' : ''}`);
        out.push(`- **${labels[rel]}:** ${items.join(', ')}${m.size > 15 ? ` … +${m.size - 15} more` : ''}`);
      }
    };
    group(model.out.get(id) || [], (e) => e.to, REL_OUT);
    group(model.in.get(id) || [], (e) => e.from, REL_IN);
    return out;
  };

  const fileDir = (n: IndexNode): string => {
    if (n.kind === 'file') return n.parent || '';
    const f = n.path ? model.get(n.path) : undefined;
    return f ? f.parent || '' : n.parent || '';
  };

  // ---- code/<dir>.md
  for (const [dir, files] of [...dirsWithFiles].sort((a, b) => a[0].localeCompare(b[0]))) {
    const page = pagePathForDir(dir);
    const sources: string[] = [];
    const L: string[] = [];
    const dn = dir ? model.get(dir) : undefined;
    const title = dir || '(repository root)';
    L.push(`# ${title}`, '');
    const crumbs = dir ? model.ancestors(dir).concat([dir]).map((a) => model.get(a)!) : [];
    if (crumbs.length > 1) L.push(`_${crumbs.map((c) => c.name).join(' / ')}${dn && dn.kind !== 'dir' ? ` · ${dn.kind}` : ''}_`, '');
    const firstDoc = files.map((f) => f.doc && f.doc.summary).find(Boolean);
    const prod = files.filter((f) => !f.test), tests = files.filter((f) => f.test);
    L.push(`${firstDoc ? firstDoc + ' ' : ''}This directory holds ${prod.length} source file${prod.length === 1 ? '' : 's'}${tests.length ? ` and ${tests.length} test file${tests.length === 1 ? '' : 's'}` : ''}.`, '');
    L.push('| File | Language | Symbols | Summary |', '|---|---|---|---|');
    for (const f of files) L.push(`| ${link(page, f.id, f.name)}${f.test ? ' _(test)_' : ''} | ${mdEsc(f.language)} | ${model.descendants(f.id).length} | ${mdEsc(f.doc ? f.doc.summary : '')} |`);
    L.push('');

    // Directory-level dependencies (aggregated).
    const deps = new Map<string, number>(), rdeps = new Map<string, number>();
    const inside = new Set(files.flatMap((f) => [f.id, ...model.descendants(f.id)]));
    for (const id of inside) {
      for (const e of model.out.get(id) || []) {
        if (inside.has(e.to) || e.relation === 'member' || e.relation === 'tested_by') continue;
        const d = fileDir(model.get(e.to)!);
        if (d !== dir) deps.set(d, (deps.get(d) || 0) + (e.count || 1));
      }
      for (const e of model.in.get(id) || []) {
        if (inside.has(e.from) || e.relation === 'member' || e.relation === 'tested_by') continue;
        const d = fileDir(model.get(e.from)!);
        if (d !== dir) rdeps.set(d, (rdeps.get(d) || 0) + (e.count || 1));
      }
    }
    const dirLink = (d: string) => {
      let rel = path.posix.relative(path.posix.dirname(page), pagePathForDir(d));
      if (!rel.startsWith('.')) rel = './' + rel;
      return dirsWithFiles.has(d) ? `[${d || '(root)'}](${rel})` : `\`${d || '(root)'}\``;
    };
    if (deps.size || rdeps.size) {
      L.push('## Dependencies', '');
      if (deps.size) L.push(`- **Uses:** ${[...deps].sort((a, b) => b[1] - a[1]).map(([d, c]) => `${dirLink(d)} (${c})`).join(', ')}`);
      if (rdeps.size) L.push(`- **Used by:** ${[...rdeps].sort((a, b) => b[1] - a[1]).map(([d, c]) => `${dirLink(d)} (${c})`).join(', ')}`);
      L.push('');
    }

    for (const f of files) {
      sources.push(`repo://${f.path}`);
      L.push(`## ${f.name}`, '', `Source: \`${cite(f)}\`${f.test ? ' · test file' : ''}`, '');
      if (f.doc) L.push(docText(f.doc, 2), '');
      const fl = relLines(page, f.id);
      if (fl.length) L.push(...fl, '');
      const lang = f.language ? f.language.toLowerCase().split(/[^a-z+#]/)[0] : '';
      const walk = (id: string, depth: number) => {
        for (const cid of model.childrenOf(id)) {
          const n = model.get(cid)!;
          if (n.status === 'added') continue;
          L.push(`${depth === 0 ? '###' : '####'} ${n.kind} ${qualName(n)}`, '', `\`${cite(n)}\``, '');
          if (n.signature) L.push('```' + lang, n.signature, '```', '');
          if (n.doc) L.push(docText(n.doc, 3), '');
          else if (!n.test) L.push('_No docstring._', '');
          if (n.routes) L.push(`- **Routes:** ${n.routes.map((r) => `\`${r.method || 'ANY'} ${r.path}\``).join(', ')}`);
          if (n.externalBases) L.push(`- **Bases (external):** ${n.externalBases.map((b) => '`' + b.name + '`').join(', ')}`);
          const kids = model.childrenOf(cid);
          if (kids.length && depth > 0) L.push(`- **Members:** ${kids.map((k) => link(page, k)).join(', ')}`);
          L.push(...relLines(page, cid));
          if (n.ambiguousLinks) L.push(`- **Ambiguous (not linked):** ${n.ambiguousLinks.map((a) => `${a.relation} ${a.detail} → ${a.candidates.map((c) => link(page, c)).join(' / ')}`).join('; ')}`);
          L.push('');
          if (kids.length && depth === 0) walk(cid, depth + 1);
        }
      };
      walk(f.id, 0);
    }
    pages.set(page, { type: 'module', title, sources, body: L.join('\n') });
  }

  // ---- services.md
  {
    const page = 'services.md';
    const L = ['# Services and cross-project links', ''];
    const units = [...model.nodes.values()].filter((n) => n.kind === 'repository' || n.kind === 'package');
    if (units.length) {
      L.push('| Project | Kind | Language | Package | Revision |', '|---|---|---|---|---|');
      for (const u of units) L.push(`| \`${u.id}\` | ${u.kind} | ${mdEsc(u.language)} | ${mdEsc(u.packageName)} | ${u.rev ? u.rev + (u.dirty ? '+dirty' : '') : ''} |`);
      L.push('');
    } else L.push('_Single project — no separately built packages detected._', '');
    const table = (title: string, rel: string, head: string) => {
      const list = index.edges.filter((e) => e.relation === rel && (e.crossProject || rel === 'depends_on'));
      L.push(`## ${title}`, '');
      if (!list.length) { L.push('_None found._', ''); return; }
      L.push(`| From | To | ${head} | Confidence |`, '|---|---|---|---|');
      for (const e of list) L.push(`| ${link(page, e.from)} | ${link(page, e.to)} | \`${mdEsc(e.detail)}\` | ${e.confidence} |`);
      L.push('');
    };
    table('HTTP calls', 'http_calls', 'Route');
    table('Messages (topics / queues)', 'messages', 'Topic');
    table('Package dependencies', 'depends_on', 'Package');
    const amb = [...model.nodes.values()].filter((n) => n.ambiguousLinks);
    L.push('## Ambiguous (not linked)', '');
    if (!amb.length) L.push('_None._', '');
    else {
      L.push('These calls matched more than one candidate, so no edge was drawn. Check them by hand.', '');
      for (const n of amb) for (const a of n.ambiguousLinks!) L.push(`- ${link(page, n.id)} — ${a.relation} \`${a.detail}\` → ${a.candidates.map((c) => link(page, c)).join(', ')}`);
      L.push('');
    }
    const routes = [...model.nodes.values()].filter((n) => n.routes);
    L.push('## HTTP routes served', '');
    if (!routes.length) L.push('_None detected._', '');
    else {
      L.push('| Route | Handler |', '|---|---|');
      for (const n of routes) for (const r of n.routes!) L.push(`| \`${r.method || 'ANY'} ${r.path}\` | ${link(page, n.id)} |`);
      L.push('');
    }
    pages.set(page, { type: 'services', title: 'Services and cross-project links', sources: units.map((u) => `repo://${u.path || u.id}`), body: L.join('\n') });
  }

  // ---- quickstart.md
  const fanIn = new Map<string, number>();
  for (const e of index.edges) {
    if (['calls', 'renders', 'instantiates', 'uses_type', 'http_calls', 'extends', 'implements'].includes(e.relation)) fanIn.set(e.to, (fanIn.get(e.to) || 0) + (e.count || 1));
  }
  const central = [...fanIn].filter(([id]) => { const n = model.get(id); return !!n && !n.test && n.kind !== 'file'; })
    .sort((a, b) => b[1] - a[1]).slice(0, 12);
  {
    const page = 'quickstart.md';
    const L = [`# Quickstart: ${meta.name || 'this codebase'}`, ''];
    L.push(`${meta.projectLabel || ''}${meta.rev ? ` · indexed at \`${meta.rev}${meta.dirty ? '+dirty' : ''}\`` : ''}. This wiki is generated by Code Atlas from the ast-index code graph and rebuilt by \`codeatlas sync\`, so it reflects the code, not anyone's opinion of it.`, '');
    L.push('## How to use this wiki (agents)', '');
    L.push('- Start at [index.md](./index.md) for the project map, then open the page of the directory you need under `code/`.');
    L.push('- Each symbol section cites its source as `repo://path#Lstart-Lend`. Read that range before editing.');
    L.push('- **Called by / Used by** lines are the blast radius of a change. Run `codeatlas impact <symbol>` for the transitive version and the affected tests.');
    L.push('- Search across this repo, or its whole workspace: `codeatlas search "<words>"`. With MCP, use `codeatlas_search` / `codeatlas_read`.');
    L.push('- Describe planned changes as a Code Atlas proposal (`codeatlas.proposal/v1`) so reviewers can see them on the graph.', '');
    if (central.length) {
      L.push('## Most depended-on symbols', '', 'Changing these affects the most code:', '');
      for (const [id, c] of central) { const n = model.get(id)!; L.push(`- ${link(page, id)} — ${c} incoming references${n.doc ? ': ' + n.doc.summary : ''}`); }
      L.push('');
    }
    const routes = [...model.nodes.values()].filter((n) => n.routes);
    if (routes.length) {
      L.push('## Entry points (HTTP routes)', '');
      for (const n of routes) L.push(`- ${n.routes!.map((r) => `\`${r.method || 'ANY'} ${r.path}\``).join(', ')} → ${link(page, n.id)}`);
      L.push('');
    }
    const testFiles = fileNodes.filter((f) => f.test);
    if (testFiles.length) {
      L.push('## Tests', '');
      for (const f of testFiles.slice(0, 30)) L.push(`- ${link(page, f.id, f.path)}`);
      if (testFiles.length > 30) L.push(`- … ${testFiles.length - 30} more`);
      L.push('');
    }
    L.push('## Directories', '');
    for (const d of [...dirsWithFiles.keys()].sort()) {
      const files = dirsWithFiles.get(d)!;
      const sum = files.map((f) => f.doc && f.doc.summary).find(Boolean);
      L.push(`- [${d || '(root)'}](./${pagePathForDir(d)}) — ${files.length} files${sum ? ': ' + sum : ''}`);
    }
    L.push('');
    pages.set(page, { type: 'quickstart', title: 'Quickstart', sources: [], body: L.join('\n') });
  }

  // ---- index.md (built last so it can link to everything)
  {
    const c = meta.counts;
    const L = [`# ${meta.name || 'Codebase'} — Code Atlas wiki`, ''];
    const projects = meta.workspace && meta.workspace.mode === 'multi' && meta.workspace.projects ? meta.workspace.projects : null;
    L.push(`- **Projects:** ${projects ? projects.map((p) => '`' + p.path + '`').join(', ') : '1'}`);
    if (c) L.push(`- **Size:** ${c.files} files, ${c.symbols} symbols, ${c.edges} links${c.documentable ? `, ${c.documented}/${c.documentable} symbols documented` : ''}`);
    const lk = meta.links;
    if (lk && (lk.http || lk.messages || lk.packages)) L.push(`- **Cross-project links:** ${lk.http} HTTP, ${lk.messages} topic, ${lk.packages + lk.imports} package — see [services.md](./services.md)`);
    L.push('- **Start here:** [quickstart.md](./quickstart.md)', '');
    const st = model.stats();
    L.push('## Kinds', '', Object.entries(st.kinds).sort((a, b) => b[1] - a[1]).map(([k, v]) => `\`${k}\` ${v}`).join(' · '), '');
    L.push('## Relations', '', Object.entries(st.relations).sort((a, b) => b[1] - a[1]).map(([k, v]) => `\`${k}\` ${v}`).join(' · '), '');
    L.push('## Pages', '');
    for (const p of [...pages.keys()].sort()) L.push(`- [${p}](./${p})`);
    L.push('');
    pages.set('index.md', { type: 'index', title: `${meta.name || 'Codebase'} wiki`, sources: [], body: L.join('\n'), extra: { okf_version: '0.2' } });
  }
  return pages;
}

/**
 * Render final page text (front matter + body), keeping `generated.at`
 * stable when the body did not change (like OpenWiki).
 */
export function renderPages(pages: Map<string, WikiPage>, prev: Partial<PageManifest> | null, info: { now: string; generator: string }): { files: Map<string, string>; manifest: PageManifest } {
  const files = new Map<string, string>();
  const manifest: PageManifest = { version: WIKI_VERSION, generator: info.generator, pages: {} };
  for (const [p, pg] of pages) {
    const hash = sha(pg.body);
    const old = prev && prev.pages ? prev.pages[p] : undefined;
    const at = old && old.hash === hash ? old.at : info.now;
    const fm: Record<string, FmValue> = { type: pg.type, title: pg.title, ...(pg.extra || {}), generated: { by: info.generator, at }, status: 'current', sources: pg.sources };
    files.set(p, frontMatter(fm) + pg.body.replace(/\n{3,}/g, '\n\n').trimEnd() + '\n');
    manifest.pages[p] = { hash, at, sources: pg.sources.length };
  }
  return { files, manifest };
}
