/*
 * Fix one by one, in the IDE: the checked findings (or every shown one) are fixed in one Agent-mode chat of the
 * engine, one turn per finding; after each turn the repository is re-indexed and the finding is marked fixed, not
 * fixed or skipped (a finding an earlier fix already removed counts as fixed). Progress is a cancellable
 * notification (Cancel stops the queue and aborts the current turn), a status bar item skips the current finding,
 * and a results page lists every finding with its outcome. The queue keeps running whichever editor or chat is shown;
 * when it ends, Show changes opens every edit in the native multi-diff (each revertible).
 */
import * as vscode from 'vscode';
import { agentScope, type AtlasStore } from '../store';
import type { FindingsTree } from '../views/findings';
import type { Finding } from '../types';

/** The shared prompts the queue and Document Everything send (src/shared/prompts.ts). */
interface PromptsModule {
  /** The fix prompt for code findings and missing docs. */
  mixedFixPrompt(items: Finding[]): string;
  /** Is a finding from before a fix still among the findings? */
  findingStillThere(f: Finding, findings: Finding[]): boolean;
  /** Missing-docs findings by level (folders, files, symbols). */
  docGapPhases(findings: Finding[], kindOf: (id: string) => string | undefined): { phase: DocPhase; findings: Finding[] }[];
  /** How many gaps of a level one turn takes. */
  docBatchSize(phase: DocPhase): number;
  /** The prompt of one Document Everything turn. */
  docBatchPrompt(phase: DocPhase, batch: Finding[]): string;
}
/** A level of Document Everything. */
type DocPhase = 'folders' | 'files' | 'symbols';

/** What happened to one finding of the queue. */
type Outcome = 'fixed' | 'not fixed' | 'skipped' | 'error';

/** The scheme of the queue's results page. */
const QUEUE_SCHEME = 'codeatlas-queue';

/** The running queue: its findings, position, outcomes, chat, and the stop / skip requests. */
interface Queue { items: Finding[]; i: number; results: Outcome[]; chat: string; stop: boolean; skip: boolean }

/** Register Fix One by One, Stop, Skip and the results page, and Document Everything Missing (folders, then files, then symbols, batch by batch in one Agent chat; re-indexed after each batch; stops when nothing is missing, after two batches without progress or on Cancel). After each turn the shown index is refreshed (a workspace re-synced) and fully loaded before the findings are checked. */
export function registerQueue(ctx: vscode.ExtensionContext, store: AtlasStore, findings: FindingsTree): void {
  let queue: Queue | null = null;
  let last: Queue | null = null;
  /** Whether Document Everything is running (one at a time, not beside a fix queue). */
  let docsRunning = false;
  const page = vscode.Uri.from({ scheme: QUEUE_SCHEME, path: '/fix-one-by-one.md' });
  const pageChanged = new vscode.EventEmitter<vscode.Uri>();
  const skipItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
  skipItem.command = 'codeatlas.findings.skipQueue';
  skipItem.tooltip = vscode.l10n.t('Stop this finding and go on with the next');
  /** The results page: each finding with its outcome (✓ fixed, ✗ not fixed, ↷ skipped, ! error, → now). */
  const markdown = (): string => {
    const q = queue || last;
    if (!q) return `# ${vscode.l10n.t('Fix one by one')}\n\n${vscode.l10n.t('No queue has run yet.')}\n`;
    const mark: Record<Outcome, string> = { fixed: '✓', 'not fixed': '✗', skipped: '↷', error: '!' };
    const fixed = q.results.filter((r) => r === 'fixed').length;
    return `# ${vscode.l10n.t('Fix one by one')}: ${Math.min(q.i + 1, q.items.length)} / ${q.items.length} · ${vscode.l10n.t('{0} fixed', fixed)}${queue ? '' : q.stop ? ` · ${vscode.l10n.t('stopped')}` : ` · ${vscode.l10n.t('done')}`}\n\n`
      + q.items.map((f, i) => `${i + 1}. ${q.results[i] ? mark[q.results[i]] : queue && i === q.i ? '→' : '·'} **${f.rule}** — ${f.file}:${f.line} ${f.message}${q.results[i] ? ` _(${q.results[i]})_` : ''}`).join('\n') + '\n';
  };
  /** Redraw the results page and the skip item. */
  const render = () => {
    pageChanged.fire(page);
    if (queue) { skipItem.text = `$(debug-step-over) ${vscode.l10n.t('Skip')} ${queue.i + 1}/${queue.items.length}`; skipItem.show(); } else skipItem.hide();
    void vscode.commands.executeCommand('setContext', 'codeatlas.queueRunning', !!queue);
  };
  ctx.subscriptions.push(pageChanged, skipItem, vscode.workspace.registerTextDocumentContentProvider(QUEUE_SCHEME, { onDidChange: pageChanged.event, provideTextDocumentContent: markdown }));

  /** Wait until the chat's current turn settles. */
  const settled = (chat: string) => new Promise<void>((resolve) => {
    const sub = store.core.on(store.core.EV.aiEvent, (p: { chat: string; event: { type: string } }) => { if (p.chat === chat && p.event.type === 'settled') { sub.dispose(); resolve(); } });
  });

  /** Show the results page. */
  const showPage = async () => { const doc = await vscode.languages.setTextDocumentLanguage(await vscode.workspace.openTextDocument(page), 'markdown'); await vscode.window.showTextDocument(doc, { preview: true, preserveFocus: true, viewColumn: vscode.ViewColumn.Beside }); };

  ctx.subscriptions.push(
    vscode.commands.registerCommand('codeatlas.findings.fixOneByOne', async () => {
      if (queue) { void vscode.window.showWarningMessage(vscode.l10n.t('A fix queue is already running: Stop it first.')); return; }
      const root = store.root;
      if (!root || !store.index) return;
      const sel = findings.selection();
      const items = (sel.length ? sel : store.findings()).slice(0, 200);
      if (!items.length) { void vscode.window.showInformationMessage(vscode.l10n.t('No findings to fix.')); return; }
      const ok = await vscode.window.showInformationMessage(vscode.l10n.t('Fix {0} finding(s) one by one in one chat? Each fix edits files and can be reviewed and reverted.', items.length), { modal: true }, vscode.l10n.t('Fix one by one'));
      if (!ok) return;
      const lib = store.core.lib<PromptsModule>('shared/prompts.js');
      const q: Queue = { items, i: 0, results: [], chat: `queue-${Date.now().toString(36)}`, stop: false, skip: false };
      queue = q; render(); void showPage();
      try {
        await store.core.call('aiStart', agentScope.key || root, 'auto', q.chat, undefined, 'user');
        await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: vscode.l10n.t('Fixing one by one'), cancellable: true }, async (progress, token) => {
          token.onCancellationRequested(() => { q.stop = true; void store.core.call('aiAbort', q.chat).catch(() => undefined); render(); });
          for (; q.i < q.items.length && !q.stop; q.i++) {
            const f = q.items[q.i];
            q.skip = false; render();
            progress.report({ message: `${q.i + 1}/${q.items.length} · ${f.rule} — ${f.file}:${f.line}`, increment: 100 / q.items.length });
            if (!lib.findingStillThere(f, store.allFindings())) { q.results[q.i] = 'fixed'; continue; } // fixed by an earlier step
            const done = settled(q.chat);
            try { await store.core.call('aiPrompt', `${lib.mixedFixPrompt([f])}\n\nFix only this finding; then stop.`, q.chat, `Fix ${f.rule} at ${f.file}:${f.line}`); }
            catch (e) { q.results[q.i] = 'error'; void vscode.window.showErrorMessage(`Code Atlas: ${e instanceof Error ? e.message : String(e)}`); break; }
            await done;
            if (q.skip) { q.results[q.i] = 'skipped'; continue; }
            if (q.stop) { q.results[q.i] = 'skipped'; break; }
            await store.refresh({ sync: true }).catch(() => undefined);
            q.results[q.i] = lib.findingStillThere(f, store.allFindings()) ? 'not fixed' : 'fixed';
          }
        });
      } catch (e) { void vscode.window.showErrorMessage(`Code Atlas: ${e instanceof Error ? e.message : String(e)}`); }
      finally {
        last = q; queue = null; render();
        const fixed = q.results.filter((r) => r === 'fixed').length;
        const pick = await vscode.window.showInformationMessage(`${q.stop ? vscode.l10n.t('Stopped.') + ' ' : ''}${vscode.l10n.t('Fixed {0} of {1}.', fixed, q.items.length)}`, vscode.l10n.t('Show changes'), vscode.l10n.t('Results'));
        if (pick === vscode.l10n.t('Show changes')) await vscode.commands.executeCommand('codeatlas.chat.showChanges', q.chat);
        else if (pick) await showPage();
      }
    }),
    vscode.commands.registerCommand('codeatlas.docs.all', async () => {
      if (queue || docsRunning) { void vscode.window.showWarningMessage(vscode.l10n.t('A fix queue is already running: Stop it first.')); return; }
      const root = store.root;
      if (!root || !store.index) return;
      const lib = store.core.lib<PromptsModule>('shared/prompts.js');
      /** The gaps by level in the index as it is now. */
      const gaps = () => { const kinds = new Map((store.index?.nodes || []).map((n) => [n.id, n.kind])); return lib.docGapPhases(store.allFindings(), (id) => kinds.get(id)); };
      const total = gaps().reduce((n, g) => n + g.findings.length, 0);
      if (!total) { void vscode.window.showInformationMessage(vscode.l10n.t('Everything is documented.')); return; }
      const go = vscode.l10n.t('Document everything');
      if (await vscode.window.showInformationMessage(vscode.l10n.t('Ask the assistant to write {0} missing docs (folders, then files, then symbols)? Files are edited; every change can be reviewed and reverted.', total), { modal: true }, go) !== go) return;
      const chat = `docs-${Date.now().toString(36)}`;
      const left: Record<DocPhase, string> = { folders: '', files: '', symbols: '' };
      let stop = false;
      docsRunning = true;
      try {
        await store.core.call('aiStart', agentScope.key || root, 'auto', chat, undefined, 'user');
        await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: vscode.l10n.t('Documenting everything'), cancellable: true }, async (progress, token) => {
          token.onCancellationRequested(() => { stop = true; void store.core.call('aiAbort', chat).catch(() => undefined); });
          for (const phase of ['folders', 'files', 'symbols'] as const) {
            let stalled = 0;
            // batch by batch: re-index after each, stop when nothing is missing, after two turns without progress, or on Cancel
            for (let round = 0; round < 40 && !stop; round++) {
              const g = gaps().find((x) => x.phase === phase);
              if (!g) break;
              const before = g.findings.length;
              const batch = g.findings.slice(0, lib.docBatchSize(phase));
              progress.report({ message: vscode.l10n.t('{0}: {1} left…', phase, before) });
              const done = settled(chat);
              await store.core.call('aiPrompt', lib.docBatchPrompt(phase, batch), chat, `Document ${phase}: ${batch.length} of ${before}`);
              await done;
              await store.refresh({ sync: true }).catch(() => undefined);
              const after = (gaps().find((x) => x.phase === phase) || { findings: [] }).findings.length;
              stalled = after >= before ? stalled + 1 : 0;
              if (stalled >= 2) { left[phase] = vscode.l10n.t('no progress, {0} left', after); break; }
            }
            const n = (gaps().find((x) => x.phase === phase) || { findings: [] }).findings.length;
            if (!left[phase]) left[phase] = n ? vscode.l10n.t('{0} left', n) : vscode.l10n.t('done');
            if (stop) break;
          }
        });
      } catch (e) { void vscode.window.showErrorMessage(`Code Atlas: ${e instanceof Error ? e.message : String(e)}`); }
      finally { docsRunning = false; }
      const rest = gaps().reduce((n, g) => n + g.findings.length, 0);
      const summary = `${stop ? vscode.l10n.t('Stopped.') + ' ' : ''}${rest ? vscode.l10n.t('Finished with {0} docs findings left', rest) : vscode.l10n.t('Everything is documented.')} (${(['folders', 'files', 'symbols'] as const).map((p) => `${p}: ${left[p] || '—'}`).join(' · ')})`;
      const pick = await vscode.window.showInformationMessage(summary, vscode.l10n.t('Show changes'));
      if (pick) await vscode.commands.executeCommand('codeatlas.chat.showChanges', chat);
    }),
    vscode.commands.registerCommand('codeatlas.findings.stopQueue', () => { if (!queue) return; queue.stop = true; void store.core.call('aiAbort', queue.chat).catch(() => undefined); render(); }),
    vscode.commands.registerCommand('codeatlas.findings.skipQueue', () => { if (!queue) return; queue.skip = true; void store.core.call('aiAbort', queue.chat).catch(() => undefined); }),
    vscode.commands.registerCommand('codeatlas.findings.queueResults', showPage),
  );
}
