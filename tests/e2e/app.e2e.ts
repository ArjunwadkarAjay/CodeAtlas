/*
 * End-to-end test: launches the real Electron app on the sample project and
 * drives it with Playwright. Needs a display (use xvfb-run on Linux CI):
 *   npm run test:e2e -- --shots <dir>
 */
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import assert from 'assert';
import { startFakeLlm } from '../fixtures/fake-llm.js';

/* Playwright is resolved at runtime (preinstalled globally or as a dev dependency). */
interface Page {
  on(ev: string, cb: (x: { type(): string; text(): string } & Error) => void): void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  waitForFunction<A = any>(fn: (arg: A) => unknown, arg?: A, opts?: { timeout?: number }): Promise<unknown>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  evaluate<T, A = any>(fn: (arg: A) => T, arg?: A): Promise<T>;
  screenshot(o: { path: string }): Promise<unknown>;
  click(sel: string): Promise<void>;
  waitForSelector(sel: string, o?: { timeout?: number }): Promise<unknown>;
  textContent(sel: string): Promise<string | null>;
}
interface ElectronApp { firstWindow(): Promise<Page>; close(): Promise<void> }
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { _electron: electron } = require('playwright') as { _electron: { launch(o: object): Promise<ElectronApp> } };

const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const SAMPLE = path.join(ROOT, 'examples', 'sample-project');
const shotsArg = process.argv.indexOf('--shots');
const SHOTS = shotsArg > 0 ? path.resolve(process.argv[shotsArg + 1]) : path.join(ROOT, 'tests', 'e2e', 'screenshots');

// Page-side code: window.CA is exposed by the renderer for tests. The page's
// CSP forbids eval, so every predicate is a function (injected via CDP).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
declare const window: { CA: Any };
declare const document: Any;

async function main(): Promise<void> {
  fs.mkdirSync(SHOTS, { recursive: true });
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'codeatlas-e2e-'));
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const executablePath = require(path.join(ROOT, 'node_modules', 'electron')) as string;
  const app = await electron.launch({
    executablePath,
    args: [ROOT, '--no-sandbox', '--repo', SAMPLE],
    env: { ...process.env, CODEATLAS_USER_DATA: userData, OPENWIKI_CONFIG_DIR: path.join(userData, 'openwiki'), CODEATLAS_CACHE_DIR: path.join(userData, 'cache'), ELECTRON_DISABLE_SECURITY_WARNINGS: '1' },
  });
  const errors: string[] = [];
  const win = await app.firstWindow();
  win.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  win.on('pageerror', (e) => errors.push(String(e)));
  const step = (name: string) => console.log('✓', name);
  const shot = (name: string) => win.screenshot({ path: path.join(SHOTS, name) });
  const findId = (suffix: string) => win.evaluate((sfx: string) => [...window.CA.app.state.model.nodes.keys()].find((k: string) => k.endsWith(sfx)) as string, suffix);

  // 1. indexing finishes; the top level only shows root children
  await win.waitForFunction(() => window.CA && window.CA.app.state.model && window.CA.graph.cy.nodes().length > 0, undefined, { timeout: 180000 });
  await win.waitForFunction(() => document.querySelector('#progress').hidden, undefined, { timeout: 180000 });
  const top = await win.evaluate(() => window.CA.graph.cy.nodes().map((n: Any) => n.id()).sort() as string[]);
  console.log('  top level:', top.join(', '));
  assert.ok(top.length >= 1 && top.every((id) => !id.includes('/')), 'top level must only contain root children');
  step('top level shows only root children');
  await shot('01-top-level.png');

  // 2. double-click drills in; the breadcrumb returns
  const first = top.includes('web') ? 'web' : top[0];
  await win.evaluate((id: string) => window.CA.graph.cy.getElementById(id).emit('dbltap'), first);
  await win.waitForFunction((id: string) => window.CA.app.state.container === id, first);
  const inner = await win.evaluate(() => window.CA.graph.cy.nodes().map((n: Any) => n.id()) as string[]);
  assert.ok(inner.every((id) => id.startsWith(first + '/')), `drilled level shows children of ${first}`);
  step(`double-click drills into ${first} (${inner.length} children)`);
  await win.click('#crumbs a');
  await win.waitForFunction(() => window.CA.app.state.container === '');
  step('breadcrumb returns home');

  // 3. a documented function: inspector shows docstring + calls in/out
  await win.evaluate((id: string) => window.CA.app.reveal(id), await findId('::quote'));
  await win.waitForSelector('#inspector .doc-summary');
  const insp = (await win.textContent('#inspector')) || '';
  assert.match(insp, /Full price breakdown/);
  assert.ok(/Calls/.test(insp) && /applyDiscount/.test(insp), 'outgoing calls shown');
  assert.ok(/Called by/.test(insp) && /CartSummary/.test(insp), 'incoming calls shown');
  step('single click → inspector with docstring and calls');
  await shot('02-inspector.png');

  // 4. cross-service HTTP link shows in the inspector
  await win.evaluate((id: string) => window.CA.app.reveal(id), await findId('api.ts::fetchStock'));
  await win.waitForSelector('#inspector .doc-summary');
  assert.match((await win.textContent('#inspector')) || '', /HTTP calls[\s\S]*get_stock/);
  step('cross-service http_calls link to the Python handler');

  // 5. impact analysis + run affected tests
  await win.evaluate((id: string) => window.CA.app.reveal(id), await findId('money.ts::roundCents'));
  await win.click('#inspector button.primary');
  await win.waitForSelector('#impactBox .risk');
  const impactText = (await win.textContent('#impactBox')) || '';
  assert.match(impactText, /subtotal|applyDiscount|computeTax/);
  assert.match(impactText, /pricing\.test\.ts|cart\.test\.ts/);
  step('impact analysis lists dependents and tests');
  await win.click('#impactBox button.primary');
  await win.waitForFunction(() => /exit 0/.test((document.querySelector('#impactBox .test-output') || {}).textContent || ''), undefined, { timeout: 120000 });
  await win.waitForFunction(() => document.querySelector('#impactBox button.primary').textContent === 'Run affected tests', undefined, { timeout: 120000 });
  const out = (await win.textContent('#impactBox .test-output')) || '';
  assert.ok(!/\[exit [1-9]/.test(out), 'affected tests pass:\n' + out);
  step('affected tests ran and passed');
  await shot('03-impact-tests.png');

  // 6. file viewer: whole file with the symbol's lines highlighted, explorer lists the repo
  await win.evaluate((id: string) => window.CA.app.reveal(id), await findId('pricing.ts::quote'));
  await win.click('#inspector button[title="Open the whole file in the file viewer"]');
  await win.waitForSelector('#viewerBody pre.code .cl.hl');
  const viewer = await win.evaluate(() => ({
    hl: [...document.querySelectorAll('#viewerBody .cl.hl')].map((e: Any) => Number(e.dataset.line)),
    tokens: document.querySelectorAll('#viewerBody .hljs-keyword').length as number,
    explorer: [...document.querySelectorAll('#explorer > .tree > li > .row-item')].map((e: Any) => e.textContent) as string[],
  }));
  assert.deepEqual(viewer.hl, [31, 32, 33, 34, 35, 36], 'quote() lines highlighted');
  assert.ok(viewer.tokens > 5, 'syntax highlighted');
  assert.ok(viewer.explorer.some((t) => /web/.test(t)) && viewer.explorer.some((t) => /services/.test(t)), 'explorer lists the codebase');
  step('file viewer shows the file with the symbol highlighted');
  await shot('07-file-viewer.png');

  // 7. integrated terminal runs a shell in the repository
  await win.click('#newTerm');
  await win.waitForSelector('.term-pane:not([hidden]) .xterm');
  await win.waitForFunction(() => /\$|#|%|>/.test(document.querySelector('.term-pane:not([hidden]) .xterm-rows').textContent), undefined, { timeout: 20000 });
  await win.evaluate(() => {
    const ta = document.querySelector('.term-pane:not([hidden]) textarea');
    ta.focus();
  });
  await (win as Any).keyboard.type('echo CA_$((6*7)) && basename "$PWD"');
  await (win as Any).keyboard.press('Enter');
  await win.waitForFunction(() => /CA_42[\s\S]*sample-project/.test(document.querySelector('.term-pane:not([hidden]) .xterm-rows').textContent), undefined, { timeout: 20000 });
  step('integrated terminal runs commands in the repository');
  await shot('08-terminal.png');
  await win.click('#dockClose');

  // 7b. full file tree: non-source files are nodes, gitignored ones are not
  const tree = await win.evaluate(() => {
    const ids = [...window.CA.app.state.model.nodes.keys()] as string[];
    return { md: ids.filter((k) => /\.md$/.test(k)), pyc: ids.filter((k) => /__pycache__|\.pyc$/.test(k)) };
  });
  assert.ok(tree.md.length >= 1, 'markdown files are shown');
  assert.deepEqual(tree.pyc, [], 'gitignored files are hidden');
  step(`file tree: ${tree.md.length} markdown files shown, ignored files hidden`);

  // 7c. findings: chips, docs category, badges, inspector list with fix preview
  await win.waitForSelector('#findingChips .chip');
  const fchips = await win.evaluate(() => [...document.querySelectorAll('#findingChips .chip')].map((e: Any) => e.textContent) as string[]);
  assert.ok(fchips.some((t) => /^Docs\d+/.test(t)), 'Docs category chip: ' + fchips.join(' | '));
  assert.ok(fchips.some((t) => /float-money-formatting/.test(t)), 'project rule chip');
  await win.evaluate((id: string) => window.CA.app.reveal(id), await findId('money.ts::formatMoney'));
  await win.waitForSelector('#findingsBox li.finding');
  const money = await win.evaluate(() => document.querySelector('#findingsBox').textContent as string);
  assert.match(money, /float-money-formatting/);
  await win.click('#findingsBox li.finding button.link:last-of-type');
  await win.evaluate(() => { const b = [...document.querySelectorAll('#findingsBox button.link')].find((e: Any) => e.textContent === 'Fix preview') as Any; b.click(); });
  await win.waitForSelector('#findingsBox pre.diff:not([hidden])');
  const diff = await win.evaluate(() => document.querySelector('#findingsBox pre.diff').textContent as string);
  assert.match(diff, /formatCents\(cents\)/, 'fix preview');
  await win.evaluate(() => window.CA.app.openContainer(''));
  const badged = await win.evaluate(() => window.CA.graph.cy.nodes().filter((n: Any) => /[⚑✎]\d/.test(n.data('label'))).length as number);
  assert.ok(badged >= 1, 'finding badges on boxes');
  step(`findings: chips, ${badged} badged boxes, inspector list with fix preview`);
  await shot('09-findings.png');

  // 7d. Patterns tab: structural search highlights the matching node
  await win.click('#btnPatterns');
  await win.waitForSelector('#patternsPane:not([hidden])');
  await (win as Any).fill('#patInput', 'fetch($URL, $$$)');
  await (win as Any).selectOption('#patLang', 'TypeScript').catch(() => undefined);
  await win.click('#patRun');
  await win.waitForSelector('#patResults .pat-match, #patResults li', { timeout: 30000 });
  const hl = await win.evaluate(() => { const h = window.CA.app.state.highlight; return h ? [...h] as string[] : []; });
  assert.ok(hl.some((id) => /api\.ts/.test(id)), 'match highlighted: ' + hl.join(','));
  step('patterns tab: ast-grep search highlights matches on the graph');
  await shot('10-patterns.png');
  await win.click('#dockClose');

  // 7e. AI provider settings + OpenWiki menu + an OpenWiki command in a terminal tab
  await win.click('#btnSettings');
  const providers = await win.evaluate(() => [...document.querySelectorAll('#settingsDialog select[name=aiProvider] option')].map((o: Any) => o.value) as string[]);
  assert.ok(providers.includes('anthropic') && providers.includes('openai-compatible') && providers.includes(''), 'providers listed');
  await win.evaluate(() => (document.querySelector('#settingsDialog') as Any).close('cancel'));
  await win.click('#btnWiki');
  await win.waitForSelector('#wikiMenu .menu-item');
  const menu = await win.evaluate(() => document.querySelector('#wikiMenu').textContent as string);
  assert.match(menu, /Generate wiki/);
  assert.match(menu, /Link repositories/);
  step('settings list AI providers; Wiki menu offers OpenWiki commands');
  await shot('11-wiki-menu.png');
  await win.click('#btnWiki');
  if (/· unavailable/.test(menu)) {
    console.log('  (OpenWiki unavailable here — skipping the CLI run)');
  } else {
    await win.evaluate(() => window.CA.wiki.run('integrations'));
    await win.waitForFunction(() => /\[process exited with code 0\]/.test((document.querySelector('.term-pane:not([hidden]) .xterm-rows') || {}).textContent || ''), undefined, { timeout: 240000 });
    const tabs = await win.evaluate(() => [...document.querySelectorAll('#dockTabs .dtab')].map((e: Any) => e.textContent) as string[]);
    assert.ok(tabs.some((t) => /integrations/.test(t)), 'terminal tab titled after the command');
    step('openwiki runs in a terminal tab');
    await win.click('#dockClose');
  }

  // 7f. AI tab: pi (real CLI) + a scripted fake model. "Document missing" → proposal on the graph;
  //     Auto mode → edit snapshotted, diff shown, reverted. Needs pi (CODEATLAS_PI or `pi` on PATH).
  if (process.env.CODEATLAS_PI || process.env.CODEATLAS_E2E_PI) {
    win.on('dialog', ((d: Any) => { void d.accept(); }) as Any);
    const docProposal = {
      id: 'ai-docs', title: 'Document pricing helpers', plan: { summary: 'Add docstrings', steps: [{ id: 's1', title: 'docs', changes: ['c1'] }] },
      changes: [{ id: 'c1', op: 'modify_node', step: 's1', target: 'web/lib/money.ts::formatMoney', patch: { doc: 'Formats cents as money.' }, rationale: 'missing docs' }],
    };
    const llm = await startFakeLlm([
      { tool: 'atlas_findings', args: { category: 'docs', path: 'web' } },
      { tool: 'atlas_propose', args: { proposal: JSON.stringify(docProposal) } },
      { text: 'Proposed docs for the pricing helpers.' },
      { tool: 'write', args: { path: 'web/lib/AI_NOTES.md', content: '# AI notes\n' } },
      { text: 'Wrote notes.' },
    ]);
    await win.evaluate((url: string) => (window as Any).atlas.setSettings({ aiProvider: 'openai-compatible', aiModel: 'fake-model', aiBaseUrl: url }), llm.url);
    await win.evaluate(async () => { const s = await (window as Any).atlas.getState(); window.CA.app.state.settings = s.settings; });
    await win.evaluate((id: string) => window.CA.app.reveal(id), 'web');
    await win.waitForSelector('#findingsBox button[title^="Ask the AI to document everything"]');
    await win.click('#findingsBox button[title^="Ask the AI to document everything"]');
    await win.waitForSelector('#aiPane:not([hidden])');
    await win.waitForFunction(() => window.CA.app.state.proposals.some((p: Any) => p.id === 'ai-docs'), undefined, { timeout: 120000 });
    const aiState = await win.evaluate(() => ({
      tools: [...document.querySelectorAll('#aiLog .ai-tool .tool-name')].map((e: Any) => e.textContent) as string[],
      modified: window.CA.app.state.model.get('web/lib/money.ts::formatMoney').status as string,
      text: document.querySelector('#aiLog').textContent as string,
    }));
    assert.deepEqual(aiState.tools, ['atlas_findings', 'atlas_propose']);
    assert.equal(aiState.modified, 'modified', 'AI proposal drawn on the graph');
    step('AI plan mode: "Document missing" → pi tools → proposal on the graph');
    await shot('12-ai-plan.png');
    await win.click('#aiModeAuto');
    await win.evaluate(() => { (document.querySelector('#aiInput') as Any).value = 'Add a notes file'; });
    await win.click('#aiSend');
    await win.waitForSelector('#aiReview pre.diff', { timeout: 120000 });
    assert.ok(fs.existsSync(path.join(SAMPLE, 'web/lib/AI_NOTES.md')), 'auto mode wrote the file');
    await shot('13-ai-auto.png');
    await win.evaluate(() => { const b = [...document.querySelectorAll('#aiReview button')].find((e: Any) => e.textContent === 'Revert all') as Any; b.click(); });
    await win.waitForFunction(() => !document.querySelector('#aiReview pre.diff'), undefined, { timeout: 30000 });
    assert.ok(!fs.existsSync(path.join(SAMPLE, 'web/lib/AI_NOTES.md')), 'revert removed the file');
    step('AI auto mode: edit snapshotted, diff shown, reverted');
    await win.evaluate(() => (window as Any).atlas.aiStop());
    await llm.close();
    await win.evaluate(() => { window.CA.app.state.activeId = ''; });
    await win.evaluate(() => (window as Any).atlas.setSettings({ aiProvider: '', aiModel: '', aiBaseUrl: '' }));
    await win.click('#dockClose');
  } else console.log('  (pi not configured — skipping the AI steps; set CODEATLAS_PI)');

  // 8. proposal overlay + plan document
  const proposal = JSON.parse(fs.readFileSync(path.join(ROOT, 'examples', 'proposal.json'), 'utf8')) as { changes: unknown[] };
  await win.evaluate((p: unknown) => window.CA.app.addProposal(p, 'examples/proposal.json'), proposal);
  await win.evaluate(() => window.CA.app.openContainer('web/lib'));
  const statuses = await win.evaluate(() => {
    const s = window.CA.app.state, out: Record<string, number> = {};
    for (const n of s.model.nodes.values()) if (n.status) out[n.status] = (out[n.status] || 0) + 1;
    return { out, cards: document.querySelectorAll('#changeList .change').length as number, warnings: s.overlay.warnings as unknown[] };
  });
  console.log('  proposal statuses:', JSON.stringify(statuses.out), 'cards:', statuses.cards);
  assert.ok(statuses.out.added >= 1 && statuses.out.modified >= 1, 'proposal adds and modifies nodes');
  assert.equal(statuses.cards, proposal.changes.length, 'every change listed');
  assert.deepEqual(statuses.warnings, [], 'proposal resolves cleanly');
  step('proposal overlay applied');
  await shot('04-proposal.png');
  await win.click('#btnPlan');
  await win.waitForSelector('#planPanel .step');
  step('plan document renders');
  await shot('05-plan.png');
  await win.click('#btnPlan');

  // 9. dark theme
  await win.click('#btnTheme');
  await win.evaluate(() => window.CA.app.openContainer(''));
  await shot('06-dark.png');
  await win.click('#btnTheme');

  const real = errors.filter((e) => !/Autofill|Electron Security Warning|DevTools/.test(e));
  assert.deepEqual(real, [], 'no console errors');
  step('no console errors');
  await app.close();
  console.log(`screenshots in ${SHOTS}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
