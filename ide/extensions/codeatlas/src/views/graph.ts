/*
 * The graph in an editor tab: a webview panel that runs the app's own graph
 * modules (compiled renderer in media/app, entry idegraph.js), so Graph,
 * Canvas, Wheel and Districts with their lenses, layouts, filters, hover
 * cards and design overlays are the same code as in the Electron app. The
 * extension sends the index, settings and findings feedback; selecting a node
 * opens its code beside the graph (the Inspector follows the cursor), and
 * double-clicking opens it focused. Every view, lens, layout and navigation
 * action is a `codeatlas.*` command that posts to the panel. Colours come from
 * the VS Code theme (the app's tokens are aliased to `--vscode-*`).
 */
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as vscode from 'vscode';
import type { AtlasStore } from '../store';

/** The scheme of the "What this link means" page. */
const LINK_SCHEME = 'codeatlas-link';
/** A link picked on the graph: its drawn ends, relation and the underlying relations. */
interface LinkPick { from: string; to: string; relation: string; edges: { from: string; to: string; relation: string; line?: number }[] }
/** The engine's graph model as the link page uses it (src/shared/model.ts). */
interface LinkLib { createModel(index: unknown): { get(id: string): { name: string; path?: string } | undefined } }
/** The plain-words description of one relation (src/shared/aggregate.ts describeEdge). */
interface DescribeLib { describeEdge(model: unknown, e: unknown, code?: string): { sentence: string; purpose?: string; context?: string; evidence?: string; certainty: string } }

/** What other views use: post to the graph, reveal a node, show proposals on it and focus a change under review. */
export interface GraphApi {
  /** Post a message to the graph page, when it is open. */
  post(msg: unknown): void;
  /** Open the graph (if needed) and reveal a node in it. */
  reveal(id: string): Promise<void>;
  /** Is the graph panel open? */
  isOpen(): boolean;
  /** Show proposals on the graph (applied over the index under the review decisions); kept and sent again with every index. */
  proposals(shown: { proposals: unknown[]; review: Record<string, string> }): void;
  /** Open the graph (if needed) and show a change under review: its node, or the lowest container holding both ends of a link, highlighted and fitted. */
  focusChange(ends: string[], edge: boolean): Promise<void>;
}

/** The views of the graph panel (Flow comes with the Code Atlas chat). */
export const VIEWS = [['graph', 'Graph'], ['canvas', 'Canvas'], ['wheel', 'Wheel'], ['districts', 'Districts']] as const;
/** The lenses (same ids as the app's lens.ts). */
export const LENSES = [['none', 'None'], ['hotspots', 'Hotspots'], ['activity', 'Activity'], ['risk', 'Risk'], ['coverage', 'Coverage'], ['instability', 'Instability'], ['cycles', 'Cycles'], ['findings', 'Findings'], ['docs', 'Docs']] as const;
/** The graph layouts. */
export const LAYOUTS = [['auto', 'Auto'], ['layered', 'Layered'], ['grid', 'Grid'], ['concentric', 'Concentric'], ['circle', 'Circle']] as const;
/** The Design overlays. */
export const OVERLAYS = ['off', 'instability', 'layers', 'cycles', 'hotspots', 'patterns'] as const;

/** The app's colour tokens, taken from the VS Code theme. */
const TOKENS = `
:root,:root[data-theme="dark"]{
--bg:var(--vscode-editor-background);--panel:var(--vscode-editorWidget-background);--panel-2:var(--vscode-sideBar-background,var(--vscode-editor-background));
--canvas:var(--vscode-editor-background);--text:var(--vscode-editor-foreground);--muted:var(--vscode-descriptionForeground);--faint:var(--vscode-disabledForeground);
--line:var(--vscode-widget-border,var(--vscode-panel-border));--line-strong:var(--vscode-contrastBorder,color-mix(in srgb,var(--vscode-foreground) 22%,transparent));
--accent:var(--vscode-button-background);--accent-ink:var(--vscode-button-foreground);--accent-hover:var(--vscode-button-hoverBackground);--focus:var(--vscode-focusBorder);
--link:var(--vscode-textLink-foreground);--chip:color-mix(in srgb,var(--vscode-foreground) 8%,transparent);--chip-ink:var(--vscode-foreground);--code-bg:var(--vscode-textCodeBlock-background);
--font:var(--vscode-font-family);--mono:var(--vscode-editor-font-family);--shadow:0 2px 8px var(--vscode-widget-shadow);
--sev-error:var(--vscode-editorError-foreground);--sev-warning:var(--vscode-editorWarning-foreground);--sev-info:var(--vscode-editorInfo-foreground);
}
html,body{height:100%;margin:0;overflow:hidden;background:var(--bg);color:var(--text);font-family:var(--vscode-font-family);font-size:var(--vscode-font-size)}
body{display:flex;flex-direction:column}
.ide-top{display:flex;align-items:center;gap:8px;padding:2px 8px;border-bottom:1px solid var(--line);min-height:30px}
.ide-top .crumbs{flex:1;min-width:0;border:0;padding:0;background:none;min-height:0;flex-wrap:nowrap;overflow:hidden;white-space:nowrap}
.ide-tools{display:flex;align-items:center;gap:6px}
.ide-tools select,.view-bar select{color:var(--vscode-dropdown-foreground);background:var(--vscode-dropdown-background);border:1px solid var(--vscode-dropdown-border,transparent);border-radius:2px;padding:1px 4px;font:inherit}
.ide-tools .ibtn.on{background:var(--vscode-toolbar-activeBackground,var(--vscode-toolbar-hoverBackground))}
.ide-main{flex:1;display:flex;min-height:0}
.ide-main .canvas-wrap{flex:1;position:relative;min-width:0}
.ide-main #cy,.ide-main .alt-view{position:absolute;inset:0}
.ide-filters{width:280px;overflow:auto;padding:4px 10px;border-left:1px solid var(--line);background:var(--panel-2)}
.ide-filters h4{font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:var(--muted);margin:10px 0 4px}
.statusbar{padding:2px 8px;border-top:1px solid var(--line);color:var(--muted);font-size:11px;background:none}
.view-tab[data-view="flow"]{display:none}
[hidden]{display:none!important}
.ide-sprite{position:absolute}
`;

/** The hash of the one <style> element cytoscape injects (its container's tap highlight), allowed by the page's CSP. */
const CYTOSCAPE_STYLE = 'sha256-pgvDUBa4IjFA2yuSJ2cqcyxmNYJMborsd0ORcRv9vw8=';

/** Open, restore and drive the graph panel; register the graph commands. The shown proposals and the finding filters are sent again with every index, a node picked on the graph drives the Inspector, and a picked link opens "What this link means" beside it. */
export function registerGraph(ctx: vscode.ExtensionContext, store: AtlasStore): GraphApi {
  let panel: vscode.WebviewPanel | null = null;
  let ready = false;
  const queue: unknown[] = [];
  const app = vscode.Uri.joinPath(ctx.extensionUri, 'media', 'app');

  /** Post to the panel once its page is ready. */
  const post = (msg: unknown) => { if (panel && ready) void panel.webview.postMessage(msg); else queue.push(msg); };
  /** The engine settings the graph reads. */
  const settings = () => {
    const c = vscode.workspace.getConfiguration('codeatlas');
    return { graphLinkBudget: c.get<number>('graphLinkBudget'), graphDepth: c.get<number>('graphDepth'), viewScope: c.get<string>('viewScope') };
  };
  /** Send the index (or none yet, or the skeleton of a first index) with settings, the findings dismissed as not useful, the shown proposals and the finding filters. */
  const sendIndex = () => { post({ type: 'index', index: store.index, settings: settings(), dismissed: store.feedback.dismissed }); if (shown) post(shown); if (findingFilters) post({ type: 'command', name: 'findingFilters', arg: findingFilters }); };
  /** The Findings view's severity and category filters, applied to the graph's finding badges too. */
  let findingFilters: { hiddenSeverities: string[]; hiddenCategories: string[] } | null = null;
  /** The proposals overlaid on the graph (the last ones the Proposals view sent), resent with every index. */
  let shown: { type: 'proposals'; proposals: unknown[]; review: Record<string, string> } | null = null;

  /** The page: the app's stylesheet and icon sprite, the graph libraries, the theme tokens and the entry module. */
  const html = (w: vscode.Webview): string => {
    const nonce = crypto.randomBytes(16).toString('base64');
    /** A file of the compiled app as a webview URI. */
    const u = (...p: string[]) => w.asWebviewUri(vscode.Uri.joinPath(app, 'renderer', ...p)).toString();
    let sprite = '';
    try {
      const page = fs.readFileSync(vscode.Uri.joinPath(app, 'renderer', 'index.html').fsPath, 'utf8');
      const m = /<svg width="0" height="0"[^>]*><defs>[\s\S]*?<\/defs><\/svg>/.exec(page);
      // inline styles are blocked by the CSP: the sprite is positioned by the page's stylesheet
      sprite = m ? m[0].replace(/ style="[^"]*"/, ' class="ide-sprite"') : '';
    } catch { /* icons drawn inline still show */ }
    return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${w.cspSource} data:; font-src ${w.cspSource}; style-src ${w.cspSource} 'nonce-${nonce}' '${CYTOSCAPE_STYLE}'; script-src ${w.cspSource} 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="${u('css', 'app.css')}">
<style nonce="${nonce}">${TOKENS}</style>
</head><body>${sprite}
<script nonce="${nonce}" src="${u('vendor', 'cytoscape.min.js')}"></script>
<script nonce="${nonce}" src="${u('vendor', 'dagre.min.js')}"></script>
<script nonce="${nonce}" src="${u('vendor', 'cytoscape-dagre.js')}"></script>
<script nonce="${nonce}" type="module" src="${u('js', 'idegraph.js')}"></script>
</body></html>`;
  };

  // "What this link means": each underlying relation of a picked link in words (no AI)
  const linkPage = vscode.Uri.from({ scheme: LINK_SCHEME, path: '/link.md' });
  let linkText = '';
  const linkChanged = new vscode.EventEmitter<vscode.Uri>();
  ctx.subscriptions.push(linkChanged, vscode.workspace.registerTextDocumentContentProvider(LINK_SCHEME, { onDidChange: linkChanged.event, provideTextDocumentContent: () => linkText }));
  /** Describe a link picked on the graph: each relation's sentence from both ends' docs, the code at its line and its certainty, as a page beside the graph. */
  const showLink = async (pick: LinkPick) => {
    if (!store.index) return;
    const lib = store.core.lib<LinkLib>('shared/model.js');
    const desc = store.core.lib<DescribeLib>('shared/aggregate.js');
    const model = lib.createModel(store.index);
    /** A node's name (its id when unknown). */
    const name = (id: string) => model.get(id)?.name || id;
    const all = store.index.edges as unknown as { from: string; to: string; relation: string; line?: number }[];
    /** The code at a relation's line (files read once). */
    const files = new Map<string, string[]>();
    /** The trimmed code at a line of a file in the repository (each file read once). */
    const codeAt = (path: string | undefined, line: number | undefined) => {
      if (!path || !line) return undefined;
      if (!files.has(path)) { try { files.set(path, fs.readFileSync(store.uri(path).fsPath, 'utf8').split('\n')); } catch { files.set(path, []); } }
      return files.get(path)![line - 1]?.trim() || undefined;
    };
    const rows = pick.edges.map((p) => {
      const e = all.find((x) => x.from === p.from && x.to === p.to && x.relation === p.relation && (x.line ?? null) === (p.line ?? null)) || all.find((x) => x.from === p.from && x.to === p.to && x.relation === p.relation);
      if (!e) return '';
      const d = desc.describeEdge(model, e, codeAt(model.get(e.from)?.path, e.line));
      return `- **${d.sentence}**${d.purpose ? ` ${d.purpose}` : ''}\n${d.context ? `  ${d.context}\n` : ''}${d.evidence ? `  \`${d.evidence.replace(/`/g, "'")}\`\n` : ''}  _${d.certainty}_ · ${e.from}${e.line ? `:${e.line}` : ''}`;
    }).filter(Boolean);
    linkText = `# ${name(pick.from)} → ${name(pick.to)}\n\n${pick.relation.replace(/_/g, ' ')} · ${rows.length} relation(s)\n\n## What this link means\n\n${rows.join('\n') || '_No relation found in the index._'}\n`;
    linkChanged.fire(linkPage);
    await vscode.commands.executeCommand('markdown.showPreviewToSide', linkPage);
  };

  /** Wire a panel (new or restored after a reload): its page, and its messages (ready, open, select, a picked link, overlay warnings, commands). */
  const attach = (p: vscode.WebviewPanel) => {
    panel = p; ready = false;
    p.iconPath = vscode.Uri.joinPath(ctx.extensionUri, 'media', 'atlas.svg');
    p.webview.options = { enableScripts: true, localResourceRoots: [app, vscode.Uri.joinPath(ctx.extensionUri, 'media')] };
    p.webview.html = html(p.webview);
    p.webview.onDidReceiveMessage(async (m: { type: string; id?: string; path?: string; line?: number; endLine?: number; view?: string; lens?: string; layout?: string }) => {
      if (m.type === 'ready') { ready = true; sendIndex(); for (const x of queue.splice(0)) void p.webview.postMessage(x); }
      else if (m.type === 'select' && m.id && !m.path) void vscode.commands.executeCommand('codeatlas.inspector.select', m.id);
      else if ((m.type === 'select' || m.type === 'open') && m.path) {
        if (m.id) void vscode.commands.executeCommand('codeatlas.inspector.select', m.id);
        const line = m.line ? m.line - 1 : 0;
        const end = m.endLine ? m.endLine - 1 : line;
        // beside the graph; a single click keeps the focus in the graph (the Inspector follows the cursor)
        await vscode.window.showTextDocument(store.uri(m.path), { viewColumn: vscode.ViewColumn.Beside, preview: m.type === 'select', preserveFocus: m.type === 'select', selection: new vscode.Range(line, 0, m.type === 'open' ? line : end, 0) });
      } else if (m.type === 'link') {
        await showLink(m as unknown as LinkPick);
      } else if (m.type === 'overlay') {
        const w = (m as unknown as { warnings?: { proposal: string; change?: string; message: string }[] }).warnings || [];
        if (w.length) vscode.window.setStatusBarMessage(`Code Atlas: ${w.length} proposal change(s) could not be placed on the graph — ${w.slice(0, 2).map((x) => x.message).join('; ')}`, 8000);
      } else if (m.type === 'state') {
        void vscode.commands.executeCommand('setContext', 'codeatlas.graph.view', m.view);
        void vscode.commands.executeCommand('setContext', 'codeatlas.graph.lens', m.lens);
      }
    }, undefined, ctx.subscriptions);
    p.onDidChangeViewState(() => void vscode.commands.executeCommand('setContext', 'codeatlas.graphFocus', p.active), undefined, ctx.subscriptions);
    p.onDidDispose(() => { panel = null; ready = false; void vscode.commands.executeCommand('setContext', 'codeatlas.graphFocus', false); }, undefined, ctx.subscriptions);
  };

  /** Open the graph (or bring it forward). */
  const open = async (): Promise<void> => {
    if (panel) { panel.reveal(); return; }
    attach(vscode.window.createWebviewPanel('codeatlas.graph', 'Code Atlas Graph', { viewColumn: vscode.ViewColumn.One }, { retainContextWhenHidden: true, enableFindWidget: false }));
  };

  ctx.subscriptions.push(
    vscode.window.registerWebviewPanelSerializer('codeatlas.graph', { deserializeWebviewPanel: async (p: vscode.WebviewPanel) => { attach(p); } }),
    store.onDidChange(() => { if (panel && (store.status === 'ready' || (store.status === 'indexing' && store.index?.meta.partial))) sendIndex(); }),
    vscode.workspace.onDidChangeConfiguration((e) => { if (e.affectsConfiguration('codeatlas.graphLinkBudget') || e.affectsConfiguration('codeatlas.viewScope') || e.affectsConfiguration('codeatlas.graphDepth')) post({ type: 'settings', settings: settings() }); }),
  );

  /** Register a command that opens the graph and posts a command to it. */
  const graphCmd = (id: string, name: string, arg?: unknown) => ctx.subscriptions.push(vscode.commands.registerCommand(id, async (x?: unknown) => { await open(); post({ type: 'command', name, arg: x ?? arg }); }));
  ctx.subscriptions.push(vscode.commands.registerCommand('codeatlas.view.graph', open));
  for (const [v] of VIEWS) graphCmd(`codeatlas.center.${v}`, 'view', v);
  graphCmd('codeatlas.center.next', 'nextView');
  graphCmd('codeatlas.center.scope', 'scope');
  for (const [l] of LENSES) graphCmd(`codeatlas.center.lens.${l}`, 'lens', l);
  ctx.subscriptions.push(vscode.commands.registerCommand('codeatlas.center.lens', async () => {
    const pick = await vscode.window.showQuickPick(LENSES.map(([id, label]) => ({ id, label: id === 'none' ? 'No lens' : label })), { title: 'Lens: colour the view by a measure' });
    if (pick) { await open(); post({ type: 'command', name: 'lens', arg: pick.id }); }
  }));
  for (const [l] of LAYOUTS) graphCmd(`codeatlas.layout.${l}`, 'layout', l);
  for (const o of OVERLAYS) graphCmd(`codeatlas.design.overlay.${o}`, 'designOverlay', o);
  graphCmd('codeatlas.fit', 'fit');
  graphCmd('codeatlas.graph.zoomIn', 'zoomIn');
  graphCmd('codeatlas.graph.zoomOut', 'zoomOut');
  graphCmd('codeatlas.view.reset', 'reset');
  graphCmd('codeatlas.nav.back', 'back');
  graphCmd('codeatlas.nav.forward', 'forward');
  graphCmd('codeatlas.up', 'up');
  graphCmd('codeatlas.home', 'home');
  graphCmd('codeatlas.graph.collapseAll', 'collapseAll');
  graphCmd('codeatlas.graph.expandAll', 'expandAll');
  ctx.subscriptions.push(vscode.commands.registerCommand('codeatlas.graph.boxesDefault', async () => { await open(); post({ type: 'command', name: 'depth', arg: vscode.workspace.getConfiguration('codeatlas').get<number>('graphDepth') ?? 1 }); }));
  graphCmd('codeatlas.graph.box', 'box');
  graphCmd('codeatlas.graph.links', 'links');
  graphCmd('codeatlas.graph.nameOnly', 'nameOnly');
  graphCmd('codeatlas.graph.tests', 'tests');
  graphCmd('codeatlas.graph.filters', 'filters');
  graphCmd('codeatlas.hover.toggle', 'hover');
  graphCmd('codeatlas.graph.reveal', 'reveal');
  ctx.subscriptions.push(vscode.commands.registerCommand('codeatlas.graph.findingFilters', (f: { hiddenSeverities: string[]; hiddenCategories: string[] }) => { findingFilters = f; if (panel) post({ type: 'command', name: 'findingFilters', arg: f }); }));

  return {
    post: (msg) => { if (panel) post(msg); },
    reveal: async (id) => { await open(); post({ type: 'command', name: 'reveal', arg: id }); },
    focusChange: async (ends, edge) => { await open(); post({ type: 'command', name: 'focusChange', arg: { ends, edge } }); },
    isOpen: () => !!panel,
    proposals: (x) => { shown = { type: 'proposals', ...x }; if (panel) post(shown); },
  };
}
