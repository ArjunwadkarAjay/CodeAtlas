'use strict';
/*
 * End-to-end smoke test: launches the real Electron app on the sample
 * project and drives it with Playwright. Run under a display (xvfb-run on CI).
 *   node tests/e2e/app.e2e.js [--shots dir]
 */
const path = require('path');
const fs = require('fs');
const os = require('os');
const assert = require('assert');
const { _electron: electron } = require('playwright');

const ROOT = path.resolve(__dirname, '..', '..');
const SAMPLE = path.join(ROOT, 'examples', 'sample-project');
const shotsArg = process.argv.indexOf('--shots');
const SHOTS = shotsArg > 0 ? path.resolve(process.argv[shotsArg + 1]) : path.join(__dirname, 'screenshots');

async function main() {
  fs.mkdirSync(SHOTS, { recursive: true });
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'codeatlas-e2e-'));
  const app = await electron.launch({
    executablePath: require(path.join(ROOT, 'node_modules', 'electron')),
    args: [ROOT, '--no-sandbox', '--repo', SAMPLE],
    env: Object.assign({}, process.env, { CODEATLAS_USER_DATA: userData, ELECTRON_DISABLE_SECURITY_WARNINGS: '1' }),
  });
  const errors = [];
  const win = await app.firstWindow();
  win.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  win.on('pageerror', (e) => errors.push(String(e)));
  await win.setViewportSize({ width: 1440, height: 900 }).catch(() => {});
  const step = (name) => console.log('✓', name);

  // 1. indexing finishes and the top level shows only root children
  await win.waitForFunction(() => window.CA && CA.app.state.model && CA.graph.cy.nodes().length > 0, null, { timeout: 120000 });
  await win.waitForFunction(() => document.querySelector('#progress').hidden, null, { timeout: 120000 });
  const top = await win.evaluate(() => CA.graph.cy.nodes().map((n) => n.id()).sort());
  console.log('  top level:', top.join(', '));
  assert(top.length >= 1 && top.every((id) => !id.includes('/')), 'top level must only contain root children');
  step('top level shows only root children');
  await win.screenshot({ path: path.join(SHOTS, '01-top-level.png') });

  // 2. double-click drills in; breadcrumb returns
  const first = top.find((id) => id === 'web') || top[0];
  await win.evaluate((id) => CA.graph.cy.getElementById(id).emit('dbltap'), first);
  await win.waitForFunction((id) => CA.app.state.container === id, first);
  const inner = await win.evaluate(() => CA.graph.cy.nodes().map((n) => n.id()));
  assert(inner.every((id) => id.startsWith(first + '/')), 'drilled level shows children of ' + first);
  step(`double-click drills into ${first} (${inner.length} children)`);
  await win.click('#crumbs a');
  await win.waitForFunction(() => CA.app.state.container === '');
  step('breadcrumb returns home');

  // 3. reveal a documented function: inspector shows docstring + calls
  await win.evaluate(() => CA.app.reveal(Object.keys(Object.fromEntries(CA.app.state.model.nodes)).find((k) => k.endsWith('::quote'))));
  await win.waitForSelector('#inspector .doc-summary');
  const insp = await win.textContent('#inspector');
  assert(/Full price breakdown/.test(insp), 'docstring shown');
  assert(/Calls/.test(insp) && /applyDiscount/.test(insp), 'outgoing calls shown');
  assert(/Called by/.test(insp) && /CartSummary/.test(insp), 'incoming calls shown');
  step('single click → inspector with docstring and calls');
  await win.screenshot({ path: path.join(SHOTS, '02-inspector.png') });

  // 4. impact analysis + run affected tests
  await win.evaluate(() => CA.app.reveal(Object.keys(Object.fromEntries(CA.app.state.model.nodes)).find((k) => k.endsWith('money.ts::roundCents'))));
  await win.click('#inspector button.primary');
  await win.waitForSelector('#impactBox .risk');
  const impactText = await win.textContent('#impactBox');
  assert(/subtotal|applyDiscount|computeTax/.test(impactText), 'impact lists dependents');
  assert(/pricing\.test\.ts|cart\.test\.ts/.test(impactText), 'impact lists affected tests');
  step('impact analysis lists dependents and tests');
  await win.click('#impactBox button.primary');
  await win.waitForFunction(() => /exit 0/.test((document.querySelector('.test-output') || {}).textContent || ''), null, { timeout: 120000 });
  await win.waitForFunction(() => document.querySelector('#impactBox button.primary').textContent === 'Run affected tests', null, { timeout: 120000 });
  const out = await win.textContent('.test-output');
  assert(!/\[exit [1-9]/.test(out), 'affected tests pass:\n' + out);
  step('affected tests ran and passed');
  await win.screenshot({ path: path.join(SHOTS, '03-impact-tests.png') });

  // 5. proposal overlay
  const proposal = JSON.parse(fs.readFileSync(path.join(ROOT, 'examples', 'proposal.json'), 'utf8'));
  await win.evaluate((p) => CA.app.addProposal(p, 'examples/proposal.json'), proposal);
  await win.evaluate(() => CA.app.openContainer('web/lib'));
  const statuses = await win.evaluate(() => {
    const s = CA.app.state;
    const out = {};
    for (const n of s.model.nodes.values()) if (n.status) out[n.status] = (out[n.status] || 0) + 1;
    return { out, changes: document.querySelectorAll('#changeList .change').length, warnings: s.overlay.warnings };
  });
  console.log('  proposal statuses:', JSON.stringify(statuses.out), 'cards:', statuses.changes, 'warnings:', statuses.warnings.length);
  assert(statuses.out.added >= 1 && statuses.out.modified >= 1, 'proposal adds and modifies nodes');
  assert.strictEqual(statuses.changes, proposal.changes.length, 'every change listed');
  assert.strictEqual(statuses.warnings.length, 0, 'proposal resolves cleanly: ' + JSON.stringify(statuses.warnings));
  step('proposal overlay applied');
  await win.screenshot({ path: path.join(SHOTS, '04-proposal.png') });
  await win.click('#btnPlan');
  await win.waitForSelector('#planPanel .step');
  step('plan document renders');
  await win.screenshot({ path: path.join(SHOTS, '05-plan.png') });
  await win.click('#btnPlan');

  // 6. dark theme
  await win.click('#btnTheme');
  await win.evaluate(() => CA.app.openContainer(''));
  await win.screenshot({ path: path.join(SHOTS, '06-dark.png') });
  await win.click('#btnTheme');

  const real = errors.filter((e) => !/Autofill|Electron Security Warning|DevTools/.test(e));
  assert.deepStrictEqual(real, [], 'no console errors');
  step('no console errors');
  await app.close();
  console.log(`screenshots in ${SHOTS}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
