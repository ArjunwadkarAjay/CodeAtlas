/*
 * The Electron app's AI actions, in the IDE: each opens VS Code's chat with a request for @codeatlas (its slash
 * command, the selection or file attached), so the work runs in the chat bridge (participant.ts) with the same
 * engine, modes and review as any chat — document the symbol or what is missing, explain / refactor the design,
 * draft an ADR, fix findings (the selection, the checked or the shown ones), write / describe / run tests, ask or
 * update the wiki. Also: the standards check of uncommitted changes (findings in Problems, no AI) and a new project
 * rule as an unsaved file (written only when the developer saves it); and the AI engine, provider and token (the
 * token goes into SecretStorage only, never into settings).
 */
import * as path from 'path';
import * as vscode from 'vscode';
import type { AtlasStore } from '../store';
import { findingKey, type FindingsTree } from '../views/findings';
import type { Finding } from '../types';
import { sendToChat } from './send';

/** What a chat request is about: the editor's selection (or the cursor's line), or nothing. */
type Scope = 'selection' | 'file' | 'none';

/** One AI action: its command id, the request it sends, what it attaches, and whether the developer finishes typing it. */
export interface ChatAction { id: string; query: string; scope: Scope; partial?: boolean; mode?: 'ask' | 'agent' }

/** The AI actions of the Electron palette (ids without the `codeatlas.` prefix). */
export const CHAT_ACTIONS: ChatAction[] = [
  { id: 'docs.add', query: '/docs the symbol at the cursor', scope: 'selection' },
  { id: 'docs.missing', query: '/docs everything missing in the selected code', scope: 'selection' },
  { id: 'docs.behaviour', query: 'Write the behaviour docs of this repository (openwiki/behaviour: business, terms, C4, EARS, app flows) as the codeatlas-behaviour skill describes, from the code and the existing docs.', scope: 'none', mode: 'agent' },
  { id: 'design.explain', query: '/design explain the design of the selected code: its layer, what it depends on and what depends on it, and the principles it follows or breaks', scope: 'selection' },
  { id: 'design.refactor', query: '/design suggest the refactorings of the selected code that help the design most', scope: 'selection' },
  { id: 'design.adr', query: '/propose draft an architecture decision record (Context, Decision, Consequences) for the selected code, as a new file under docs/adr', scope: 'selection' },
  { id: 'design.generate', query: '/design write codeatlas/design.yml for this repository: its layers from top to bottom, the allowed dependencies and the limits, explaining each choice', scope: 'none' },
  { id: 'findings.fixSelection', query: '/fix the findings of the selected code', scope: 'selection' },
  { id: 'tests.write', query: '/tests', scope: 'file' },
  { id: 'tests.document', query: 'Describe the test cases of this file: for each, what it checks and why, as a doc comment above it; change no test code.', scope: 'file', mode: 'agent' },
  { id: 'tests.suggestAi', query: '/propose suggest the test scenarios this code is missing (happy path, edge cases, errors), each with the behaviour it checks', scope: 'file' },
  { id: 'tests.run', query: 'Run the tests affected by my uncommitted changes (atlas_impact, then the test command detected for this repository) and explain any failure.', scope: 'none', mode: 'agent' },
  { id: 'tests.runAll', query: 'Run all tests with the test command detected for this repository and explain any failure.', scope: 'none', mode: 'agent' },
  { id: 'wikiChat', query: '/wiki ', scope: 'none', partial: true },
  { id: 'wikiInit', query: 'Generate the docs wiki of this repository (openwiki/) as the openwiki skill and openwiki/INSTRUCTIONS.md describe.', scope: 'none', mode: 'agent' },
  { id: 'wikiUpdate', query: 'Update the stale pages of the docs wiki (openwiki/) from the code that changed since they were written, as the openwiki skill describes.', scope: 'none', mode: 'agent' },
];

/** Open VS Code's chat with a request for @codeatlas; attach the selection or the file. */
async function openChat(a: ChatAction, extraQuery = ''): Promise<void> {
  const ed = vscode.window.activeTextEditor;
  const attachFiles: (vscode.Uri | { uri: vscode.Uri; range: vscode.Range })[] = [];
  if (ed && ed.document.uri.scheme === 'file' && a.scope !== 'none') {
    if (a.scope === 'selection') {
      const sel = ed.selection.isEmpty ? ed.document.lineAt(ed.selection.active.line).range : new vscode.Range(ed.selection.start, ed.selection.end);
      attachFiles.push({ uri: ed.document.uri, range: sel });
    } else attachFiles.push(ed.document.uri);
  }
  await vscode.commands.executeCommand('workbench.action.chat.open', {
    query: `@codeatlas ${a.query}${extraQuery}`,
    isPartialQuery: !!a.partial,
    attachFiles,
    ...(a.mode ? { mode: a.mode } : {}),
  });
}

/** A project rule template for New Project Rule (an ast-grep rule with its examples). */
export function ruleTemplate(id: string, language: string): string {
  return [
    `# Project rule (finding). Save to turn it on; Code Atlas re-indexes with it.`,
    `id: ${id}`,
    `languages: [${language}]`,
    'severity: warning',
    'message: "Describe what is wrong ($A)"',
    'note: Why it matters and what to write instead.',
    'rule:',
    '  pattern: console.log($A)',
    'examples:',
    '  bad: [\'console.log(user)\']',
    '  good: [\'logger.info(user)\']',
    '',
  ].join('\n');
}

/** Register the AI actions (each opens the chat with its request), Describe a Test to Write (Write tests or Suggest scenarios, sent with their full instruction), the findings fixes, the standards check, New Project Rule and the AI setup. */
export function registerActions(ctx: vscode.ExtensionContext, store: AtlasStore, findings: FindingsTree): void {
  /** Register one command. */
  const cmd = (id: string, fn: () => unknown) => ctx.subscriptions.push(vscode.commands.registerCommand(id, fn));
  for (const a of CHAT_ACTIONS) cmd(`codeatlas.${a.id}`, () => openChat(a));
  // Describe a test in plain words: the assistant writes it (tests skill), or suggests scenarios to pick
  cmd('codeatlas.tests.describe', async () => {
    const focus = await vscode.window.showInputBox({ title: vscode.l10n.t('Describe what to test'), prompt: vscode.l10n.t('In plain words, e.g. "free shipping applies only over $50, including the boundary"'), ignoreFocusOut: true });
    if (!focus?.trim()) return;
    const write = vscode.l10n.t('Write tests'), suggest = vscode.l10n.t('Suggest scenarios');
    const pick = await vscode.window.showQuickPick([{ label: write, detail: vscode.l10n.t('The assistant writes the tests, following the tests skill') }, { label: suggest, detail: vscode.l10n.t('The assistant suggests scenarios to pick from') }], { title: focus });
    if (!pick) return;
    /** The shared prompts that write tests for a described focus, or suggest scenarios for it (src/shared/prompts.ts). */
    const lib = store.core.lib<{ writeTestsPrompt(files: string[], o: { focus?: string }): string; testScenariosPrompt(focus: string): string }>('shared/prompts.js');
    const ed = vscode.window.activeTextEditor;
    const files = ed && ed.document.uri.scheme === 'file' ? [vscode.workspace.asRelativePath(ed.document.uri, false)] : [];
    if (pick.label === write) await sendToChat(`${write}: ${focus}`, lib.writeTestsPrompt(files, { focus }), 'auto');
    else await sendToChat(`${suggest}: ${focus}`, lib.testScenariosPrompt(focus), 'plan');
  });

  /** Ask the chat to fix a list of findings (their files and lines go into the request). */
  const fixFindings = async (items: Finding[], together: boolean) => {
    if (!items.length) { void vscode.window.showInformationMessage(vscode.l10n.t('No findings to fix.')); return; }
    const list = items.slice(0, 40).map((f) => `${f.file}:${f.line} ${f.rule}`).join('; ');
    await openChat({ id: 'fix', query: `/fix ${together ? 'together, in one change' : 'one at a time'}: ${list}${items.length > 40 ? ` and ${items.length - 40} more` : ''}`, scope: 'none' });
  };
  cmd('codeatlas.findings.fixTogether', () => {
    const picked = store.findings().filter((f) => findings.selected.has(findingKey(f)));
    return fixFindings(picked.length ? picked : store.findings(), true);
  });
  cmd('codeatlas.findings.fixShown', () => fixFindings(store.findings(), true));

  // Check Standards: the rules and design.yml against the uncommitted changes; the findings go to Problems.
  const standards = vscode.languages.createDiagnosticCollection('codeatlas-standards');
  ctx.subscriptions.push(standards);
  cmd('codeatlas.standards.check', async () => {
    if (!store.root) return;
    const r = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: vscode.l10n.t('Checking uncommitted changes against the standards…') },
      () => store.core.call<{ findings: Finding[]; files: number; rules: number; errors: string[] }>('standardsCheck', store.root, 'head'));
    standards.clear();
    const byFile = new Map<string, vscode.Diagnostic[]>();
    for (const f of r.findings) {
      const d = new vscode.Diagnostic(new vscode.Range(Math.max(0, f.line - 1), 0, Math.max(0, f.line - 1), 1000), f.message,
        f.severity === 'error' ? vscode.DiagnosticSeverity.Error : f.severity === 'warning' ? vscode.DiagnosticSeverity.Warning : vscode.DiagnosticSeverity.Information);
      d.source = 'Code Atlas standards'; d.code = f.rule;
      byFile.set(f.file, [...(byFile.get(f.file) || []), d]);
    }
    for (const [file, ds] of byFile) standards.set(store.uri(file), ds);
    const msg = r.findings.length
      ? vscode.l10n.t('{0} finding(s) in {1} changed file(s) ({2} rules). They are listed in Problems.', r.findings.length, r.files, r.rules)
      : vscode.l10n.t('The uncommitted changes meet the standards ({0} file(s), {1} rules).', r.files, r.rules);
    const pick = await vscode.window.showInformationMessage(msg, ...(r.findings.length ? [vscode.l10n.t('Show Problems'), vscode.l10n.t('Fix with AI')] : []));
    if (pick === vscode.l10n.t('Show Problems')) void vscode.commands.executeCommand('workbench.actions.view.problems');
    if (pick === vscode.l10n.t('Fix with AI')) void fixFindings(r.findings, true);
  });

  // New Project Rule: an unsaved codeatlas/rules/<id>.yml from a template.
  cmd('codeatlas.rules.new', async () => {
    if (!store.root) return;
    const id = await vscode.window.showInputBox({ title: vscode.l10n.t('New project rule'), prompt: vscode.l10n.t('The rule id (lower case, dashes)'), validateInput: (v) => /^[a-z][a-z0-9-]*$/.test(v) ? null : vscode.l10n.t('Use lower case letters, digits and dashes.') });
    if (!id) return;
    const ed = vscode.window.activeTextEditor;
    const language = ed && /\.tsx$/.test(ed.document.fileName) ? 'Tsx' : ed && /\.py$/.test(ed.document.fileName) ? 'Python' : ed && /\.go$/.test(ed.document.fileName) ? 'Go' : 'TypeScript';
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(path.join(store.root, 'codeatlas', 'rules', `${id}.yml`)).with({ scheme: 'untitled' }));
    const shown = await vscode.window.showTextDocument(doc);
    await shown.edit((e) => e.replace(new vscode.Range(0, 0, doc.lineCount, 0), ruleTemplate(id, language)));
  });

  // AI Assistant: engine, provider (with its base URL) and token. The token is stored in SecretStorage only.
  cmd('codeatlas.set.ai', async () => {
    const conf = vscode.workspace.getConfiguration('codeatlas');
    const engines = [
      { label: 'pi', description: vscode.l10n.t('built-in agent (API key)') },
      { label: 'pi-cli', description: vscode.l10n.t('pi CLI with its own login') },
      { label: 'claude', description: 'Claude Code (ACP)' }, { label: 'gemini', description: 'Gemini CLI (ACP)' }, { label: 'opencode', description: 'opencode (ACP)' },
    ].map((e) => ({ ...e, picked: e.label === conf.get('aiEngine') }));
    const engine = await vscode.window.showQuickPick(engines, { title: vscode.l10n.t('AI engine'), placeHolder: vscode.l10n.t('Which agent runs the AI features') });
    if (!engine) return;
    await conf.update('aiEngine', engine.label, vscode.ConfigurationTarget.Global);
    if (engine.label !== 'pi') { void vscode.window.showInformationMessage(vscode.l10n.t('{0} uses its own login: sign in with its CLI once.', engine.description)); return; }
    const providers = store.core.lib<{ PROVIDERS: { id: string; label: string; needsBaseUrl?: boolean }[] }>('main/openwiki.js').PROVIDERS;
    const provider = await vscode.window.showQuickPick(providers.map((p) => ({ label: p.label, description: p.id, p })), { title: vscode.l10n.t('AI provider') });
    if (!provider) return;
    await conf.update('aiProvider', provider.p.id, vscode.ConfigurationTarget.Global);
    if (provider.p.needsBaseUrl) {
      const url = await vscode.window.showInputBox({ title: vscode.l10n.t('Base URL'), value: conf.get<string>('aiBaseUrl') || 'http://localhost:4000/v1', ignoreFocusOut: true });
      if (url === undefined) return;
      await conf.update('aiBaseUrl', url, vscode.ConfigurationTarget.Global);
    }
    const token = await vscode.window.showInputBox({ title: vscode.l10n.t('API key for {0}', provider.label), prompt: vscode.l10n.t('Kept in VS Code\'s secret storage; it only reaches the agent\'s process environment. Leave empty to keep the current key.'), password: true, ignoreFocusOut: true });
    if (token) await ctx.secrets.store('codeatlas.aiToken', token.trim());
    vscode.window.setStatusBarMessage(vscode.l10n.t('Code Atlas: AI set to {0}', provider.label), 4000);
  });
}
