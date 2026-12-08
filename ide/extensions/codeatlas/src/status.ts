/*
 * The status bar item: index state (indexing with its progress message,
 * ready with node / relation / finding counts, or failed), with a rich
 * tooltip; clicking it shows the Findings view, or re-indexes after an error.
 * A second item shows the docs coverage (symbols documented) with every level
 * (repositories, folders, files, symbols) in its tooltip; it opens the Docs view.
 */
import * as vscode from 'vscode';
import type { AtlasStore } from './store';

/** Show the index status in the status bar (with what is shown: the folder, a workspace or an index file, and Back to the repository), and the docs coverage item that opens the Docs view. Labels are translated with vscode.l10n. */
export function registerStatus(ctx: vscode.ExtensionContext, store: AtlasStore): void {
  const item = vscode.window.createStatusBarItem('codeatlas.status', vscode.StatusBarAlignment.Left, 10);
  item.name = 'Code Atlas';
  /** Redraw the index item from the store: the index state (a first view while the skeleton of a first index shows), errors and warnings, and what is shown (the folder, a workspace or an index file). Labels are translated with vscode.l10n. */
  const render = () => {
    if (!store.root) { item.hide(); return; }
    const shown = store.findings();
    const errors = shown.filter((f) => f.severity === 'error').length;
    const warnings = shown.filter((f) => f.severity === 'warning').length;
    if (store.status === 'indexing') {
      item.text = '$(sync~spin) Code Atlas';
      item.tooltip = store.message || vscode.l10n.t('Indexing…');
      item.command = undefined;
    } else if (store.status === 'error') {
      item.text = '$(warning) Code Atlas';
      item.tooltip = `Indexing failed: ${store.message}\n\nClick to re-index.`;
      item.command = 'codeatlas.reindex';
    } else if (store.index) {
      const m = store.index.meta as { files?: number; languages?: string[] };
      item.text = `$(type-hierarchy) ${shown.length ? `$(error) ${errors} $(warning) ${warnings}` : 'Code Atlas'}`;
      const md = new vscode.MarkdownString(undefined, true);
      const from = store.sourceLabel();
      const partial = !!(store.index.meta as { partial?: boolean }).partial;
      if (from) item.text += ` · ${from}`;
      md.appendMarkdown(`**Code Atlas** — ${partial ? 'first view (folders and files; the graph follows)' : from ? `showing ${from}` : 'index ready'}\n\n`);
      md.appendMarkdown(`${store.index.nodes.length} nodes · ${store.index.edges.length} relations${m.files ? ` · ${m.files} files` : ''}\n\n`);
      md.appendMarkdown(`${shown.length} findings (${errors} errors, ${warnings} warnings)${store.allFindings().length > shown.length ? `, ${store.allFindings().length - shown.length} hidden` : ''}\n\n`);
      md.appendMarkdown('[Show findings](command:codeatlas.view.findings) · [Sync](command:codeatlas.sync) · [Re-index](command:codeatlas.reindex)' + (from ? ' · [Back to the repository](command:codeatlas.backToRepo)' : ''));
      md.isTrusted = { enabledCommands: ['codeatlas.view.findings', 'codeatlas.sync', 'codeatlas.reindex', 'codeatlas.backToRepo'] };
      item.tooltip = md;
      item.command = 'codeatlas.view.findings';
    } else {
      item.text = '$(type-hierarchy) Code Atlas';
      item.tooltip = 'Not indexed yet. Click to index.';
      item.command = 'codeatlas.reindex';
    }
    item.show();
  };
  const docs = vscode.window.createStatusBarItem('codeatlas.docsCoverage', vscode.StatusBarAlignment.Left, 9);
  docs.name = 'Code Atlas docs coverage';
  docs.command = 'codeatlas.view.wiki';
  /** Redraw the docs coverage item: documented / documentable per level (src/shared/aggregate.ts docsCoverage). */
  const renderDocs = () => {
    if (!store.index || store.status !== 'ready') { docs.hide(); return; }
    /** The documented share of symbols per level (shared/aggregate.ts docsCoverage), only levels that have symbols. */
    const cov = store.core.lib<{ docsCoverage(nodes: unknown[]): { level: string; have: number; total: number }[] }>('shared/aggregate.js').docsCoverage(store.index.nodes).filter((c) => c.total);
    if (!cov.length) { docs.hide(); return; }
    /** A coverage row as a whole percentage. */
    const pct = (c: { have: number; total: number }) => Math.round((100 * c.have) / c.total);
    const sym = cov.find((c) => /symbol/i.test(c.level)) || cov[cov.length - 1];
    docs.text = `$(book) ${pct(sym)}%`;
    const md = new vscode.MarkdownString(`**${vscode.l10n.t('Docs coverage')}**\n\n`);
    md.appendMarkdown(cov.map((c) => `- ${c.level}: ${c.have} / ${c.total} (${pct(c)}%)`).join('\n'));
    docs.tooltip = md;
    docs.show();
  };
  ctx.subscriptions.push(item, docs, store.onDidChange(render), store.onDidChange(renderDocs));
  render(); renderDocs();
}
