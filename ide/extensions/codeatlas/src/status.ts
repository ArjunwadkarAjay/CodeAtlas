/*
 * The status bar item: index state (indexing with its progress message,
 * ready with node / relation / finding counts, or failed), with a rich
 * tooltip; clicking it shows the Findings view, or re-indexes after an error.
 */
import * as vscode from 'vscode';
import type { AtlasStore } from './store';

/** Show the index status in the status bar. Labels are translated with vscode.l10n. */
export function registerStatus(ctx: vscode.ExtensionContext, store: AtlasStore): void {
  const item = vscode.window.createStatusBarItem('codeatlas.status', vscode.StatusBarAlignment.Left, 10);
  item.name = 'Code Atlas';
  /** Redraw the item from the store. Labels are translated with vscode.l10n. */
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
      md.appendMarkdown(`**Code Atlas** — index ready\n\n`);
      md.appendMarkdown(`${store.index.nodes.length} nodes · ${store.index.edges.length} relations${m.files ? ` · ${m.files} files` : ''}\n\n`);
      md.appendMarkdown(`${shown.length} findings (${errors} errors, ${warnings} warnings)${store.allFindings().length > shown.length ? `, ${store.allFindings().length - shown.length} hidden` : ''}\n\n`);
      md.appendMarkdown('[Show findings](command:codeatlas.view.findings) · [Sync](command:codeatlas.sync) · [Re-index](command:codeatlas.reindex)');
      md.isTrusted = { enabledCommands: ['codeatlas.view.findings', 'codeatlas.sync', 'codeatlas.reindex'] };
      item.tooltip = md;
      item.command = 'codeatlas.view.findings';
    } else {
      item.text = '$(type-hierarchy) Code Atlas';
      item.tooltip = 'Not indexed yet. Click to index.';
      item.command = 'codeatlas.reindex';
    }
    item.show();
  };
  ctx.subscriptions.push(item, store.onDidChange(render));
  render();
}
