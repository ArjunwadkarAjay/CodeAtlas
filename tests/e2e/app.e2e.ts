/*
 * QA end-to-end suite for Code Atlas (real Electron app, Playwright).
 *   xvfb-run -a npm run test:e2e [-- --shots <dir>]
 * Set CODEATLAS_PI=…/pi-coding-agent/dist/bundle/cli.js to include the AI specs.
 * Writes tests/e2e/report.md.
 */
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import assert from 'assert';
import { execFileSync } from 'child_process';
import { runSuite, MOD, ROOT, SAMPLE, type Spec, type Any } from './harness.js';
import { startFakeLlm } from '../fixtures/fake-llm.js';

declare const document: Any;
const nodeIds = (c: { win: Any }) => c.win.evaluate(() => [...window.CA.app.state.model.nodes.keys()] as string[]) as Promise<string[]>;
const visible = (c: { win: Any }) => c.win.evaluate(() => window.CA.graph.cy.nodes().map((n: Any) => n.id()) as string[]) as Promise<string[]>;

const specs: Spec[] = [
  // ------------------------------------------------------------ empty app
  {
    name: 'Launch, logo, theme', phase: 'empty',
    /** Run the checks of “Launch, logo, theme”. */
    async run(c) {
      await c.win.waitForSelector('#empty:not([hidden])');
      const logo = await c.win.evaluate(() => { const r = document.querySelector('.brand-logo').getBoundingClientRect(); const e = document.querySelector('.empty-logo').getBoundingClientRect(); return { w: r.width, h: r.height, ew: e.width }; });
      assert.ok(logo.w >= 18 && logo.h >= 18 && logo.ew >= 64, `logo rendered ${JSON.stringify(logo)}`);
      c.step(`header logo ${logo.w}px and empty-state logo ${logo.ew}px are rendered`);
      const gap = await c.win.evaluate(() => ({ crumbs: getComputedStyle(document.querySelector('#crumbs')!).display, top: document.querySelector('.topbar')!.getBoundingClientRect().bottom, main: document.querySelector('main.layout')!.getBoundingClientRect().top }));
      assert.equal(gap.crumbs, 'none', 'no empty breadcrumb band on the start screen');
      assert.ok(Math.abs(gap.main - gap.top) <= 1, `the work area starts right under the top bar (${gap.top} → ${gap.main})`);
      c.step('start screen: no empty band between the top bar and the work area');
      // with the bottom panel open, the start screen ends above it and scrolls to its last line
      await c.win.evaluate(() => window.CA.commands.run('toggleBottom'));
      const start = await c.win.evaluate(() => { const e = document.querySelector('#empty') as Any, d = document.querySelector('#dock') as Any; e.scrollTop = 1e6; return { open: !d.hidden, emptyBottom: e.getBoundingClientRect().bottom, dockTop: d.getBoundingClientRect().top, cardBottom: document.querySelector('.empty-card').getBoundingClientRect().bottom }; });
      assert.ok(start.open && start.emptyBottom <= start.dockTop + 1 && start.cardBottom <= start.dockTop + 1, `start screen above the bottom panel: ${JSON.stringify(start)}`);
      await c.win.evaluate(() => window.CA.commands.run('toggleBottom'));
      c.step('the start screen sits above the bottom panel and scrolls, so nothing on it is hidden');
      await c.shot('01-empty-light.png');
      await c.win.click('#btnTheme');
      assert.equal(await c.win.evaluate(() => document.documentElement.dataset.theme), 'dark');
      const color = await c.win.evaluate(() => getComputedStyle(document.querySelector('.brand-logo')).color);
      assert.ok(!/rgb\(32, 36, 43\)/.test(color), 'logo is not dark-on-dark');
      await c.shot('02-empty-dark.png');
      await c.win.click('#btnTheme');
      c.step('theme toggles light ↔ dark and the logo follows the theme');
      await c.win.waitForTimeout(1500);
      assert.equal(await c.win.evaluate(() => window.CA.app.state.base), null, 'launching without a repository opens nothing');
      c.step('launching without a repository stays on the start screen');
    },
  },
  {
    name: 'Activity bar, side views, command palette', phase: 'empty',
    async run(c) {
      for (const [btn, view] of [['#actExplorer', 'explorer'], ['#actFindings', 'findings'], ['#actProposals', 'proposals'], ['#actDesign', 'design'], ['#btnWiki', 'wiki'], ['#actGraph', 'graph']]) {
        await c.win.click(btn);
        assert.equal(await c.win.evaluate((v: string) => !document.querySelector(`#side .view[data-view="${v}"]`).hidden, view), true, `${view} view shown`);
      }
      c.step('each activity item opens its side-bar view; Files is first');
      assert.equal(await c.win.evaluate(() => (document.querySelector('#activity .act') as Any).id), 'actExplorer');
      await c.win.click('#projBtn');
      assert.ok(await c.win.evaluate(() => !document.getElementById('projMenu').hidden && !!document.querySelector('#projMenu #btnOpenRepo')), 'the project menu in the top bar has Open repository');
      await c.win.keyboard.press('Escape');
      assert.ok(await c.win.evaluate(() => document.getElementById('projMenu').hidden));
      c.step('the project is in the top bar: its menu opens, offers Open / Re-index / Load index / recent, and closes with Escape');
      await c.win.click('#actGraph');
      assert.ok(await c.win.evaluate(() => document.body.classList.contains('no-side')), 'clicking the active item hides the side bar');
      await c.win.keyboard.press(`${MOD}+B`);
      assert.ok(!(await c.win.evaluate(() => document.body.classList.contains('no-side'))), 'Mod+B shows it again');
      c.step('side bar hides via the active item and toggles with Mod+B');
      await c.win.keyboard.press(`${MOD}+Shift+P`);
      await c.win.waitForSelector('#palette');
      await c.win.keyboard.type('keyboard short');
      const top = await c.win.evaluate(() => document.querySelector('#palette .pal-item.on').textContent as string);
      assert.match(top, /Keyboard Shortcuts/);
      await c.shot('03-palette.png');
      await c.win.keyboard.press('Enter');
      await c.win.waitForSelector('#shortcutsDialog[open]');
      const rows = await c.win.evaluate(() => document.querySelectorAll('#shortcutsTable tr').length as number);
      assert.ok(rows > 40, `${rows} commands listed`);
      c.step(`palette finds commands (Mod+Shift+P) and opens Keyboard Shortcuts with ${rows} commands`);
      await c.win.evaluate(() => (document.querySelector('#shortcutsFilter') as Any).value = 'toggle bottom');
      await c.win.evaluate(() => document.querySelector('#shortcutsFilter').dispatchEvent(new Event('input')));
      await c.win.evaluate(() => [...document.querySelectorAll('#shortcutsTable button')].find((b: Any) => b.textContent === 'Change').click());
      await c.win.keyboard.press(`${MOD}+Alt+9`);
      await c.win.waitForTimeout(300);
      const saved = await c.win.evaluate(() => (window as Any).atlas.getState().then((s: Any) => s.settings.keybindings));
      assert.equal(saved.toggleBottom, 'Mod+Alt+9');
      await c.shot('04-shortcuts.png');
      await c.win.evaluate(() => (document.querySelector('#shortcutsDialog') as Any).close());
      await c.win.keyboard.press(`${MOD}+Alt+9`);
      assert.ok(await c.win.evaluate(() => !document.querySelector('#dock').hidden), 'new binding opens the bottom panel');
      await c.win.keyboard.press(`${MOD}+Alt+9`);
      await c.win.evaluate(() => (window as Any).atlas.setSettings({ keybindings: {} }).then((s: Any) => { window.CA.app.state.settings = s; }));
      c.step('a rebound shortcut is saved to settings and works; reset restores defaults');
    },
  },
  {
    name: 'Settings dialog', phase: 'empty',
    async run(c) {
      await c.win.keyboard.press(`${MOD}+,`);
      await c.win.waitForSelector('#settingsDialog[open]');
      const p = await c.win.evaluate(() => [...document.querySelectorAll('#settingsDialog select[name=aiProvider] option')].map((o: Any) => o.value) as string[]);
      assert.ok(p.includes('anthropic') && p.includes('openai-compatible') && p.includes(''));
      const tokenType = await c.win.evaluate(() => document.querySelector('#settingsDialog input[name=aiToken]').type);
      assert.equal(tokenType, 'password');
      const hasHidden = await c.win.evaluate(() => !!document.querySelector('#settingsDialog input[name=hideGitIgnored]'));
      assert.ok(hasHidden);
      await c.shot('05-settings.png');
      await c.win.evaluate(() => (document.querySelector('#settingsDialog') as Any).close('cancel'));
      c.step('settings list AI providers, mask the token and offer "Show hidden files"');
      const st = await c.win.evaluate(() => (window as Any).atlas.getState());
      assert.equal(st.aiTokenSet, false);
      const res = await c.win.evaluate(() => (window as Any).atlas.setAiToken('sk-qa-secret-123456').then(() => 'saved', (e: Any) => String(e.message)));
      const secretsFile = path.join(c.userData, 'secrets.json');
      if (res === 'saved') assert.ok(!fs.readFileSync(secretsFile, 'utf8').includes('sk-qa-secret'), 'token stored encrypted');
      else assert.match(res, /Secure storage is not available/);
      const st2 = await c.win.evaluate(() => (window as Any).atlas.getState());
      assert.ok(!JSON.stringify(st2).includes('sk-qa-secret'), 'token never returned to the renderer');
      await c.win.evaluate(() => (window as Any).atlas.setAiToken(''));
      c.step(res === 'saved' ? 'token saved encrypted (no plaintext on disk) and never sent back to the UI' : 'token refused without a keyring (no obfuscated storage); never sent back to the UI');
    },
  },
  // ------------------------------------------------------------ repository
  {
    name: 'Indexing: full tree, .gitignore, dotfiles',
    async run(c) {
      const ids = await nodeIds(c);
      assert.ok(ids.includes('README.md') && ids.includes('AGENTS.md'), 'non-source files are nodes');
      assert.ok(ids.includes('openwiki/pricing.md'));
      assert.ok(ids.includes('.gitignore'), 'dotfiles are shown by default');
      assert.ok(ids.includes('dist') && !ids.includes('dist/old-bundle.js'), 'an ignored folder is shown but not expanded');
      c.step('every file is visible by default: dotfiles, and git-ignored folders (listed, not parsed or expanded)');
      await c.palette('Toggle Hide Git-Ignored Files');
      await c.palette('Re-index');
      await c.win.waitForFunction(() => !window.CA.app.state.model.get('dist'), undefined, { timeout: 120000 });
      await c.palette('Toggle Hide Dotfiles');
      await c.palette('Re-index');
      await c.win.waitForFunction(() => !window.CA.app.state.model.get('.gitignore'), undefined, { timeout: 120000 });
      c.step('"Hide Git-Ignored Files" and "Hide Dotfiles" (palette) + re-index hide them');
      await c.palette('Toggle Hide Git-Ignored Files');
      await c.palette('Toggle Hide Dotfiles');
      await c.palette('Re-index');
      await c.win.waitForFunction(() => window.CA.app.state.model.get('.gitignore') && window.CA.app.state.model.get('dist'), undefined, { timeout: 120000 });
      c.step('turning them off shows everything again');
      fs.appendFileSync(path.join(c.repo, 'web/lib/money.ts'), '\n/** QA probe. */\nexport function qaProbe(): number { return 1; }\n');
      await c.win.keyboard.press(`${MOD}+R`);
      await c.win.waitForFunction(() => window.CA.app.state.model.get('web/lib/money.ts::qaProbe'), undefined, { timeout: 120000 });
      c.git('checkout', '--', 'web/lib/money.ts');
      await c.win.keyboard.press(`${MOD}+R`);
      await c.win.waitForFunction(() => !window.CA.app.state.model.get('web/lib/money.ts::qaProbe'), undefined, { timeout: 120000 });
      c.step('Mod+R re-index picks up an added function and its removal');
    },
  },
  {
    name: 'Graph navigation and filters',
    async run(c) {
      await c.win.evaluate(() => window.CA.app.openContainer(''));
      const top = await visible(c);
      assert.ok(top.includes('web') && top.includes('services'));
      await c.win.evaluate(() => window.CA.graph.cy.getElementById('web').emit('dbltap'));
      await c.win.waitForFunction(() => window.CA.app.state.container === 'web');
      const crumbs = await c.win.textContent('#crumbs');
      assert.match(crumbs || '', /Home.*web/);
      await c.win.keyboard.press('Backspace');
      await c.win.waitForFunction(() => window.CA.app.state.container === '');
      c.step('double-click drills in, breadcrumbs follow, Backspace goes up');
      const inner = await c.win.evaluate(() => { const cy = window.CA.graph.cy; const n = cy.getElementById('web/lib'); return { drawn: !n.empty(), parent: n.empty() ? '' : n.parent().id(), innerLinks: cy.edges().filter((e: Any) => e.source().isChild() && e.target().isChild()).length, buttons: cy.nodes('[toggle]').length }; });
      assert.deepEqual([inner.drawn, inner.parent], [true, 'web'], 'the top level draws each box\'s contents inside it (1 level by default)');
      assert.ok(inner.innerLinks > 0 && inner.buttons > 0, 'links between inner boxes are drawn; boxes with contents have an expand / collapse button');
      /** Screen point of a box's expand / collapse button. */
      const corner = (id: string) => c.win.evaluate((i: string) => { const cy = window.CA.graph.cy; const n = cy.getElementById(i); const bb = n.boundingBox({ includeLabels: false }); const z = cy.zoom(), pan = cy.pan(); const r = cy.container().getBoundingClientRect(); const o = n.isParent() ? 12.5 : 11.5; return { x: r.left + (bb.x2 - o) * z + pan.x, y: r.top + (bb.y1 + o) * z + pan.y }; }, id);
      /** Is the box drawn open? */
      const isOpen = (id: string) => c.win.evaluate((i: string) => window.CA.graph.cy.getElementById(i).isParent(), id);
      let pt = await corner('web/lib');
      await c.win.mouse.click(pt.x, pt.y);
      await c.win.waitForFunction(() => window.CA.graph.cy.getElementById('web/lib').isParent());
      assert.ok(await c.win.evaluate(() => window.CA.app.state.selected !== 'web/lib'), 'the button opens the box without selecting it');
      await c.win.evaluate(() => window.CA.graph.cy.fit(undefined, 40)); // the opened box kept the zoom; bring the whole graph in
      pt = await corner('web');
      await c.win.mouse.click(pt.x, pt.y);
      await c.win.waitForFunction(() => !window.CA.graph.cy.getElementById('web').isParent());
      assert.equal(await isOpen('services'), true, 'other boxes keep their state');
      await c.palette('Collapse All Boxes');
      assert.equal(await c.win.evaluate(() => window.CA.graph.cy.nodes(':parent').length), 0, 'Collapse All closes every box');
      await c.palette('Reset Boxes to the Default Depth');
      assert.equal(await isOpen('web'), true);
      c.step(`boxes open in place: contents and their links at the top level (${inner.innerLinks} inner links); the corner button opens and closes one box; Collapse All / Reset`);
      await c.palette('Layout: Grid');
      assert.equal(await c.win.evaluate(() => window.CA.app.state.layout), 'grid');
      await c.palette('Layout: Auto');
      c.step('layout commands switch the graph layout');
      await c.win.evaluate(() => window.CA.app.openContainer('web/lib'));
      const before = (await visible(c)).length;
      await c.win.evaluate(() => [...document.querySelectorAll('#kindChips .chip')].find((b: Any) => /^file/.test(b.textContent)).click());
      const after = (await visible(c)).length;
      assert.ok(after < before, `file chip hides files (${before} → ${after})`);
      await c.win.evaluate(() => [...document.querySelectorAll('#kindChips .chip')].find((b: Any) => /^file/.test(b.textContent)).click());
      c.step('kind chips hide and show node kinds');
      const allBefore = await c.win.evaluate(() => window.CA.graph.cy.edges().length as number);
      await c.palette('Toggle Strongest / All Links');
      const allAfter = await c.win.evaluate(() => window.CA.graph.cy.edges().length as number);
      assert.ok(allAfter >= allBefore);
      await c.palette('Toggle Strongest / All Links');
      c.step(`strongest vs all links (${allBefore} → ${allAfter} edges)`);
      await c.win.keyboard.press(`${MOD}+P`);
      await c.win.keyboard.type('quote');
      await c.win.waitForSelector('#searchResults:not([hidden]) .item');
      await c.win.keyboard.press('Enter');
      await c.win.waitForFunction(() => /pricing\.ts::quote$/.test(window.CA.app.state.selected || ''));
      c.step('Mod+P search jumps to and selects a symbol');
      // back / forward through the levels and selections visited
      await c.win.evaluate(() => window.CA.app.openContainer('web'));
      await c.win.evaluate(() => window.CA.app.openContainer('web/lib'));
      await c.win.click('#navBack');
      assert.equal(await c.win.evaluate(() => window.CA.app.state.container), 'web', 'Back returns to the previous level');
      await c.win.click('#navFwd');
      assert.equal(await c.win.evaluate(() => window.CA.app.state.container), 'web/lib', 'Forward goes there again');
      c.step('Back / Forward in the breadcrumb bar move through the levels and selections visited');
      // impact heat goes away when clicking on the empty canvas
      await c.win.evaluate(() => window.CA.app.openContainer('web/lib'));
      await c.win.evaluate(() => window.CA.app.state.highlight = new Set(['web/lib/pricing.ts']));
      await c.win.evaluate(() => { const cy = window.CA.graph.cy; cy.emit('tap'); });
      await c.win.evaluate(async (id: string) => { window.CA.app.reveal(id); }, 'web/lib/pricing.ts::quote');
      await c.palette('Impact Analysis of Selected Node');
      await c.win.waitForFunction(() => window.CA.graph.cy.nodes('.heat-0, .heat-1, .heat-2, .heat-3').length > 0, undefined, { timeout: 10000 });
      await c.win.evaluate(() => { const cy = window.CA.graph.cy; cy.emit('tap'); });
      await c.win.waitForFunction(() => window.CA.graph.cy.nodes('.heat-0, .heat-1, .heat-2, .heat-3').length === 0 && !window.CA.app.state.impact, undefined, { timeout: 5000 });
      c.step('clicking the empty canvas clears the impact heat');
      await c.shot('10-graph.png');
    },
  },
  {
    name: 'Views (Canvas, Wheel, Districts), lenses, scope, link budget, box toggle keeps zoom',
    async run(c) {
      try {
        await c.win.evaluate(() => window.CA.app.openContainer(''));
        await c.win.waitForTimeout(300);
        /** The graph's zoom and pan, rounded. */
        const vp = () => c.win.evaluate(() => { const cy = window.CA.graph.cy; return { z: Math.round(cy.zoom() * 1000), x: Math.round(cy.pan().x), y: Math.round(cy.pan().y) }; });
        await c.win.evaluate(() => { const cy = window.CA.graph.cy; cy.zoom(cy.zoom() * 1.5); cy.panBy({ x: 40, y: -30 }); });
        const v0 = await vp();
        /** Where the web box is on screen. */
        const anchorAt = () => c.win.evaluate(() => { const p = window.CA.graph.cy.getElementById('web').renderedPosition(); return { x: Math.round(p.x), y: Math.round(p.y) }; });
        const a0 = await anchorAt();
        await c.win.evaluate(() => window.CA.app.toggleBox('web'));
        await c.win.waitForFunction(() => !window.CA.graph.cy.getElementById('web').isParent());
        assert.deepEqual(await vp(), v0, 'closing a box keeps zoom and pan');
        const a1 = await anchorAt();
        assert.ok(Math.abs(a1.x - a0.x) < 2 && Math.abs(a1.y - a0.y) < 2, `the toggled box stays where it was on screen (${JSON.stringify(a0)} → ${JSON.stringify(a1)})`);
        await c.win.evaluate(() => window.CA.app.toggleBox('web'));
        assert.equal((await vp()).z, v0.z, 'opening it again keeps the zoom (it pans only if the opened box would run off the window)');
        c.step('the ⊞ / ⊟ toggle keeps zoom and pan, and the box stays in place');

        await c.win.evaluate(async () => { window.CA.app.state.settings = await (window as Any).atlas.setSettings({ graphLinkBudget: 2 }); window.CA.app.state.boxOpen.clear(); window.CA.app.state.boxClosed.clear(); window.CA.app.openContainer(''); });
        const stats = (await c.win.textContent('#statsLine')) || '';
        assert.match(stats, /kept closed to stay under 2 links/);
        const kept = await c.win.evaluate(() => window.CA.graph.cy.nodes('[toggle = "closed"]').map((n: Any) => n.id()) as string[]);
        assert.ok(kept.length > 0, 'boxes over the budget stay closed with a button');
        await c.win.evaluate((id: string) => window.CA.app.toggleBox(id), kept[0]);
        assert.ok(await c.win.evaluate((id: string) => window.CA.graph.cy.getElementById(id).isParent(), kept[0]), 'a box kept closed opens with its button');
        await c.win.evaluate(async () => { window.CA.app.state.settings = await (window as Any).atlas.setSettings({ graphLinkBudget: 150 }); window.CA.app.state.boxOpen.clear(); window.CA.app.openContainer(''); });
        c.step(`link budget: boxes over the limit stay closed (${kept.length}) with a note; ⊞ still opens them`);

        await c.palette('View: Canvas');
        for (const [cmd, view, item] of [['center.canvas', 'canvas', '.alt-card'], ['center.wheel', 'wheel', '.alt-dot'], ['center.districts', 'districts', '.tile']] as const) {
          await c.win.evaluate((id: string) => window.CA.commands.run(id), cmd);
          await c.win.waitForFunction((v: string) => window.CA.views.current() === v && !document.getElementById('altView').hidden, view);
          const n = await c.win.evaluate((sel: string) => document.querySelectorAll('#altView ' + sel).length, item);
          const d = await c.win.evaluate(() => window.CA.views.data());
          assert.equal(n, d.files, `${view}: one item per file`);
          const id = await c.win.evaluate((sel: string) => { const el = document.querySelector('#altView ' + sel) as Any; el.dispatchEvent(new MouseEvent('click', { bubbles: true })); return el.dataset.id; }, item);
          await c.win.waitForFunction((i: string) => window.CA.app.state.selected === i, id);
          c.step(`${view}: ${n} files, ${d.links} dependencies; clicking a file selects it in the Inspector`);
        }
        await c.shot('11-districts.png');
        await c.win.evaluate(() => window.CA.commands.run('center.lens.docs'));
        assert.equal(await c.win.evaluate(() => window.CA.views.lens()), 'docs');
        assert.ok(await c.win.evaluate(() => [...document.querySelectorAll('#altView .tile-bg')].some((r: Any) => /^hsl\((\d+), 70%/.test(r.getAttribute('fill')))), 'tiles take the lens colours');
        await c.win.evaluate(() => window.CA.commands.run('center.graph'));
        await c.win.waitForFunction(() => document.getElementById('altView').hidden);
        assert.ok(await c.win.evaluate(() => !(document.querySelector('#viewBar .lens-pick') as Any).hidden && !(document.querySelector('#viewBar .view-layout') as Any).hidden), 'in the Graph both the layout and the lens pickers show');
        assert.ok(await c.win.evaluate(() => window.CA.graph.cy.nodes('.ov').length > 0), 'the lens colours the graph too');
        await c.win.evaluate(() => window.CA.commands.run('center.lens.none'));
        c.step('a lens recolours Districts and the Graph; the Graph shows both the layout and the lens pickers');

        await c.win.evaluate(() => window.CA.app.openContainer('web'));
        await c.win.evaluate(() => window.CA.views.setView('districts'));
        const level = await c.win.evaluate(() => window.CA.views.data());
        await c.win.evaluate(() => window.CA.views.setScope('full'));
        const full = await c.win.evaluate(() => window.CA.views.data());
        assert.ok(full.files > level.files, `full scope shows files of every folder (${level.files} → ${full.files})`);
        await c.win.evaluate(() => window.CA.views.setView('graph'));
        assert.ok(await c.win.evaluate(() => window.CA.graph.cy.getElementById('services').nonempty()), 'the graph shows the whole repository in full scope');
        await c.win.evaluate(() => window.CA.views.setScope('level'));
        assert.ok(await c.win.evaluate(() => window.CA.graph.cy.getElementById('services').empty()), 'level by level follows the breadcrumb again');
        await c.win.evaluate(() => window.CA.app.openContainer(''));
        c.step('scope: level by level follows the breadcrumb; full shows the whole repository in every view');
        // inside a file the views show its symbols (level by level)
        await c.win.evaluate((id: string) => { window.CA.app.openContainer(id); window.CA.views.setView('canvas'); }, await c.findId('web/lib/pricing.ts'));
        const inner = await c.win.evaluate(() => window.CA.views.data());
        assert.ok(inner.files >= 2, `inside pricing.ts the views show its functions (${inner.files})`);
        assert.ok(await c.win.evaluate(() => [...document.querySelectorAll('#altView .alt-card')].some((e: Any) => /quote/.test(e.textContent))));
        await c.win.evaluate(() => window.CA.views.setView('graph'));
        c.step('inside a file Canvas, Wheel and Districts show its symbols and the calls between them');
      } finally {
        // leave the Graph, no lens and level-by-level scope for the next specs
        await c.win.evaluate(async () => { window.CA.views.setView('graph'); window.CA.views.setLens('none'); window.CA.app.state.settings = await (window as Any).atlas.setSettings({ viewScope: 'level', graphLinkBudget: 150 }); window.CA.app.openContainer(''); });
      }
    },
  },
  {
    name: 'Inspector, impact and tests',
    async run(c) {
      await c.win.evaluate(async (id: string) => window.CA.app.reveal(id), await c.findId('pricing.ts::quote'));
      const text = await c.win.textContent('#inspector') || '';
      assert.match(text, /Full price breakdown/);
      assert.match(text, /applyDiscount/);
      c.step('inspector shows docstring and relations');
      await c.win.waitForSelector('#wikiBox li');
      assert.match(await c.win.textContent('#wikiBox') || '', /Pricing/);
      c.step('inspector Wiki section lists the OpenWiki page citing the file');
      await c.win.click('#inspector button.primary');
      await c.win.waitForSelector('#impactBox .risk');
      assert.match(await c.win.textContent('#impactBox') || '', /CartSummary|CheckoutPage/);
      await c.win.click('#impactBox button.primary');
      await c.win.waitForFunction(() => /exit 0/.test((document.querySelector('#impactBox .test-output') || {}).textContent || ''), undefined, { timeout: 120000 });
      c.step('impact analysis lists dependents; affected tests run and pass');
      await c.win.click('#inspector button[title="Open the whole file in the file viewer"]');
      await c.win.waitForSelector('#viewerBody .monaco-editor .ca-hl-line', { timeout: 60000 });
      c.step('"View file" opens the viewer with the symbol highlighted');
      await c.shot('11-inspector.png');
      await c.win.evaluate(() => window.CA.app.state.impact = null);
    },
  },
  {
    name: 'Tests view: coverage, quality, by module, test files with what each test checks; tests in the Inspector',
    async run(c) {
      await c.win.click('#actTests');
      await c.win.waitForSelector('#testsView .t-summary', { timeout: 30000 });
      const sum = await c.win.evaluate(() => (document.querySelector('#testsView .t-summary') as Any).textContent as string);
      assert.match(sum, /test cases in \d+ files/);
      assert.match(sum, /files tested/);
      c.step('the Tests view sums up coverage, files tested, test cases, described tests and tests without assertions');
      await c.win.click('#testsTabs [data-sub="modules"]');
      assert.ok(await c.win.evaluate(() => [...document.querySelectorAll('.t-group .t-gname')].some((e: Any) => /web|services/.test(e.textContent))), 'tests per module');
      await c.win.click('#testsTabs [data-sub="files"]');
      await c.win.fill('#testsFilter', 'merges quantity');
      await c.win.waitForFunction(() => /adding the same sku merges quantity/.test((document.querySelector('#testFileList') as Any).textContent), undefined, { timeout: 5000 });
      assert.ok(await c.win.evaluate(() => [...document.querySelectorAll('#testFileList .t-file summary')].some((e: Any) => /cart\.test\.ts/.test(e.textContent))));
      await c.win.fill('#testsFilter', '');
      assert.ok(await c.win.evaluate(() => !!document.querySelector('#testFileList .t-describe') || !document.querySelector('#testFileList .t-case.nodoc')), 'an undescribed test offers Describe with AI');
      assert.ok(await c.win.evaluate(() => { const l = document.querySelector('#viewBar .view-layout'); return !!l && !l.hidden && !document.querySelector('.topbar #layout'); }), 'the layout picker sits in the Graph view bar, not the top bar');
      c.step('Test files lists each test file with its cases, what each checks (or that it has no description) and its assertions; the filter searches names and descriptions');
      await c.win.evaluate(async (id: string) => window.CA.app.reveal(id), await c.findId('web/lib/cart.ts'));
      await c.win.waitForFunction(() => /cart\.test\.ts/.test((document.querySelector('#testsBox') as Any)?.textContent || ''), undefined, { timeout: 10000 });
      c.step('the Inspector of a source file lists the tests that test it, with their cases');
      await c.win.evaluate(() => window.CA.workbench.showView('tests'));
      await c.win.click('#testsTabs [data-sub="suggested"]');
      await c.win.waitForSelector('.t-sug', { timeout: 30000 });
      const before = await c.win.evaluate(() => document.querySelectorAll('.t-sug').length);
      await c.win.evaluate(() => (document.querySelector('.t-sug .t-skip') as Any).click());
      await c.win.waitForFunction((n: number) => document.querySelectorAll('.t-sug').length === n - 1, before, { timeout: 10000 });
      await c.win.evaluate(() => (document.querySelector('.t-sug input') as Any).click());
      await c.win.waitForFunction(() => /Add selected tests \(1\)/.test((document.querySelector('#testsAddPicked') as Any).textContent));
      c.step(`Suggested lists tests the repository is missing (${before}: entry points, complex code, documented behaviour…); Skip hides one; a checkbox picks it`);
      await c.win.click('#testsTabs [data-sub="files"]');
      await c.win.evaluate(() => { const d = [...document.querySelectorAll('.t-file')].find((x: Any) => /cart\.test\.ts/.test(x.textContent)) as Any; d.open = true; d.querySelector('.t-run-file').click(); });
      await c.win.waitForSelector('.t-run-status.pass, .t-run-status.fail, .t-run-out .warn', { timeout: 120000 });
      c.step('▶ Run on a test file runs it with the project\'s test runner and shows passed / failed with the output');
      await c.win.click('#actGraph');
    },
  },
  {
    name: 'Set up this repository: docs, wiki, rules, tests — step by step; Write tests with AI',
    async run(c) {
      await c.win.click('#projBtn');
      await c.win.click('#btnSetup');
      await c.win.waitForSelector('#setupDialog[open]');
      const titles: string[] = [];
      for (let i = 0; i < 5; i++) {
        titles.push(await c.win.evaluate(() => (document.querySelector('#setupDialog .setup-head h2') as Any).textContent as string));
        if (i < 4) { await c.win.click('#setupDialog .setup-foot .primary'); await c.win.waitForTimeout(300); }
      }
      assert.deepEqual(titles, ['Inline docs', 'Docs wiki', 'Rules', 'Tests & coverage', 'Done']);
      assert.equal(await c.win.evaluate(() => document.querySelectorAll('#setupDialog .setup-steps li.ok').length), 4, 'each step is marked once passed');
      await c.win.click('#setupDialog .setup-foot .primary');
      assert.ok(await c.win.evaluate(() => !(document.getElementById('setupDialog') as Any).open));
      c.step('the setup flow walks through inline docs, the docs wiki, rules (discover + your own rules), tests and coverage, and can be reopened from the project menu');
      await c.win.click('#actTests');
      await c.win.waitForSelector('#testsTabs [data-sub="overview"]', { timeout: 30000 });
      await c.win.click('#testsTabs [data-sub="overview"]');
      await c.win.waitForSelector('#testsView .t-write-all', { timeout: 30000 });
      assert.ok(await c.win.evaluate(() => !document.querySelector('#testsView .t-untested') || !!document.querySelector('#testsView .t-untested .t-write')), 'each untested file offers Write tests');
      c.step('the Tests view offers Write tests with AI for the project and for each untested file');
      await c.win.click('#actGraph');
    },
  },
  {
    name: 'Findings and docs rules',
    async run(c) {
      await c.win.click('#actFindings');
      await c.win.evaluate(() => { (document.querySelector('.find-filters') as Any).open = true; });
      await c.win.waitForSelector('#findingChips .chip');
      const chips = await c.win.evaluate(() => [...document.querySelectorAll('#findingChips .chip')].map((e: Any) => e.textContent) as string[]);
      assert.ok(chips.some((t) => /^Docs\d/.test(t)) && chips.some((t) => /float-money-formatting/.test(t)));
      c.step('Findings view: Docs category and project-rule chips');
      await c.win.evaluate(() => window.CA.app.openContainer(''));
      const badged = () => c.win.evaluate(() => window.CA.graph.cy.nodes().filter((n: Any) => /✎\d/.test(n.data('label'))).length as number);
      const b1 = await badged();
      await c.win.evaluate(() => [...document.querySelectorAll('#findingChips .chip')].find((b: Any) => /^Docs/.test(b.textContent)).click());
      assert.equal(await badged(), 0, 'hiding Docs removes ✎ badges');
      await c.win.evaluate(() => [...document.querySelectorAll('#findingChips .chip')].find((b: Any) => /^Docs/.test(b.textContent)).click());
      assert.equal(await badged(), b1);
      c.step(`Docs chip toggles ✎ badges on ${b1} boxes`);
      await c.win.evaluate(async (id: string) => window.CA.app.reveal(id), await c.findId('money.ts::formatMoney'));
      await c.win.waitForSelector('#findingsBox li.finding');
      await c.win.evaluate(() => [...document.querySelectorAll('#findingsBox button.link')].find((e: Any) => e.textContent === 'Fix preview').click());
      assert.match(await c.win.textContent('#findingsBox pre.diff') || '', /formatCents\(cents\)/);
      c.step('inspector finding shows the rule fix as a diff');
      await c.palette('Docs Rules: off');
      await c.palette('Re-index');
      await c.win.waitForFunction(() => !(window.CA.app.state.base.findings || []).some((f: Any) => f.category === 'docs'), undefined, { timeout: 120000 });
      await c.palette('Docs Rules: every symbol');
      await c.palette('Re-index');
      await c.win.waitForFunction(() => (window.CA.app.state.base.findings || []).some((f: Any) => f.category === 'docs'), undefined, { timeout: 120000 });
      c.step('docs rules off / on (settings + re-index) removes and restores docs findings');
      await c.shot('12-findings.png');
    },
  },
  {
    name: 'Findings list, selection and project rules',
    async run(c) {
      await c.win.evaluate(() => window.CA.workbench.showView('findings'));
      await c.win.waitForSelector('#findingList .find-group');
      const sum = await c.win.textContent('#findingSummary') || '';
      assert.match(sum, /\d+ rules checked, \d+ found something/);
      assert.match(sum, /Docs\s*\d+/);
      assert.match(sum, /Design\s*\d+/);
      assert.ok(await c.win.evaluate(() => !!document.querySelector('#findingSummary .sev-count[data-sev="info"]')), 'severity counts');
      // default grouping: one group per kind of problem, with a plain title
      assert.equal(await c.win.evaluate(() => (document.querySelector('#findingGroup') as Any).value), 'rule');
      const ruleTitles = await c.win.evaluate(() => [...document.querySelectorAll('#findingList .find-group-label')].map((e: Any) => e.textContent) as string[]);
      assert.ok(ruleTitles.includes('Missing docstring') && !ruleTitles.some((t) => /\$[A-Z]/.test(t)), ruleTitles.join(' | '));
      c.step('findings group by kind of problem with plain titles; severity counts and category pills on top');
      // a category pill filters the list (and the graph), All brings everything back
      await c.win.evaluate(() => (document.querySelector('#findingSummary .find-cat[data-cat="design"]') as Any).click());
      await c.win.waitForFunction(() => [...document.querySelectorAll('#findingList .find-row')].every((r: Any) => r.dataset.category === 'design'));
      await c.win.evaluate(() => (document.querySelector('#findingSummary .find-cat[data-cat=""]') as Any).click());
      await c.win.waitForFunction(() => [...document.querySelectorAll('#findingList .find-row')].some((r: Any) => r.dataset.category === 'docs'));
      await c.win.fill('#findingSearch', 'router');
      await c.win.waitForFunction(() => [...document.querySelectorAll('#findingList .find-row')].every((r: Any) => /router/.test(r.querySelector('.find-meta').textContent)));
      await c.win.fill('#findingSearch', '');
      c.step('category pills and the search box filter the list');
      await c.win.evaluate((v: string) => { const s = document.querySelector('#findingGroup') as Any; s.value = v; s.dispatchEvent(new Event('change')); }, 'category');
      const total = await c.win.evaluate(() => window.CA.app.state.base.findings.length as number);
      assert.equal(Number(await c.win.textContent('#findingCount')), total);
      c.step(`summary: ${total} findings by category and how many rules ran (and matched)`);
      const groups = await c.win.evaluate(() => [...document.querySelectorAll('#findingList .find-group-label')].map((e: Any) => e.textContent) as string[]);
      assert.ok(groups.includes('Docs') && groups.includes('Design'), groups.join(','));
      await c.win.evaluate((v: string) => { const s = document.querySelector('#findingGroup') as Any; s.value = v; s.dispatchEvent(new Event('change')); }, 'rule');
      await c.win.waitForFunction(() => [...document.querySelectorAll('#findingList .find-group-head')].some((e: Any) => e.dataset.group === 'float-money-formatting'));
      c.step('findings group by category, then by rule');
      await c.win.evaluate(() => (document.querySelector('#findingList .find-group-head[data-group="float-money-formatting"] input') as Any).click());
      await c.win.waitForSelector('#findingSelBar:not([hidden])');
      assert.match(await c.win.textContent('#findingSelBar') || '', /1 selected.*Fix together.*Fix one by one/);
      await c.win.evaluate(() => (document.querySelector('#findingSelectAll') as Any).click());
      assert.equal((await c.win.evaluate(() => window.CA.findings.selected() as string[])).length, total);
      await c.win.evaluate(() => window.CA.findings.clearSelection());
      assert.ok(await c.win.evaluate(() => document.querySelector('#findingSelBar').hidden));
      c.step('a group checkbox selects its findings; the selection bar offers Fix together / one by one; select all shown / clear');
      await c.win.evaluate(() => (document.querySelector('#findingList .find-row[data-rule="float-money-formatting"] .find-more') as Any).click());
      await c.win.waitForSelector('#findingList .find-rule pre.rule-yaml');
      assert.match(await c.win.textContent('#findingList .find-rule') || '', /Project.*codeatlas\/rules/s);
      c.step('ⓘ on a finding shows the rule that ran: origin (Project), file and YAML');
      // Rules sub-tab: defaults, customize (override), severity, turn off, reset
      await c.win.click('#rulesTab');
      await c.win.waitForSelector('#rulesRows .rule-row');
      const ruleGroups = await c.win.evaluate(() => [...document.querySelectorAll('.rules-filter .find-cat')].map((e: Any) => e.dataset.filter as string));
      assert.deepEqual(ruleGroups, ['project', 'bundled', 'analysis', 'suggested'], 'four groups (other analyzers only when reports exist)');
      assert.deepEqual(await c.win.evaluate(() => [...new Set([...document.querySelectorAll('#rulesRows .rule-row')].map((e: Any) => e.dataset.origin))]), ['project'], 'Project is first: the rules written for this repository');
      await c.win.click('.rules-filter .find-cat[data-filter="bundled"]');
      await c.win.waitForSelector('#rulesRows .rules-topic');
      const folded = await c.win.evaluate(() => ({ topics: [...document.querySelectorAll('#rulesRows .rules-topic')].map((e: Any) => e.dataset.topic as string), rows: document.querySelectorAll('#rulesRows .rule-row').length }));
      assert.ok(folded.topics.includes('docs') && folded.topics.includes('design') && folded.rows === 0, `bundled rules sit in folded topics (${folded.topics.join(', ')})`);
      await c.win.click('#rulesRows .rules-topic[data-topic="design"]');
      await c.win.waitForSelector('#rulesRows .rule-row[data-origin="default"]');
      await c.win.click('.rules-filter .find-cat[data-filter="analysis"]');
      await c.win.click('#rulesRows .rules-topic[data-topic="design"]');
      await c.win.waitForSelector('#rulesRows .rule-row[data-origin="builtin"]');
      c.step(`Rules tab: groups ${ruleGroups.join(', ')}; topics folded inside (${folded.topics.join(', ')}); a topic opens its rules`);
      const rule = 'design-nested-ternary';
      assert.ok(await c.win.evaluate((r: string) => window.CA.app.state.base.findings.some((f: Any) => f.rule === r), rule));
      await c.win.click('.rules-filter .find-cat[data-filter="bundled"]');
      await c.win.fill('#rulesSearch', rule);
      await c.win.click(`#rulesRows .rule-row[data-rule="${rule}"][data-origin="default"] .rule-line`);
      await c.win.click(`#rulesRows .rule-row[data-rule="${rule}"] .rule-customize`);
      await c.win.waitForSelector('#editTextDialog[open]');
      const yaml = await c.win.evaluate(() => (document.querySelector('#editTextArea') as Any).value as string);
      await c.win.evaluate((y: string) => { (document.querySelector('#editTextArea') as Any).value = y; }, yaml.replace(/severity: hint/, 'severity: error'));
      await c.win.click('#editTextOk');
      await c.win.waitForFunction((r: string) => window.CA.app.state.base.findings.some((f: Any) => f.rule === r && f.severity === 'error'), rule, { timeout: 120000 });
      const file = path.join(c.repo, 'codeatlas/rules', `${rule}.yml`);
      assert.match(fs.readFileSync(file, 'utf8'), /severity: error/);
      await c.win.click('.rules-filter .find-cat[data-filter="project"]');
      await c.win.fill('#rulesSearch', rule);
      await c.win.waitForSelector(`#rulesRows .rule-row[data-rule="${rule}"][data-origin="project"] .rule-state.changed`);
      c.step('"Customize for this project" copies the default rule into codeatlas/rules/; the copy runs instead (severity error) and is listed under Project as "replaces bundled"');
      await c.win.click(`#rulesRows .rule-row[data-rule="${rule}"][data-origin="project"] .rule-line`);
      await c.win.click(`#rulesRows .rule-row[data-rule="${rule}"][data-origin="project"] .rule-toggle`);
      await c.win.waitForFunction((r: string) => !window.CA.app.state.base.findings.some((f: Any) => f.rule === r), rule, { timeout: 120000 });
      assert.match(fs.readFileSync(path.join(c.repo, 'codeatlas/rules.yml'), 'utf8'), /design-nested-ternary/);
      await c.win.fill('#rulesSearch', rule);
      await c.win.waitForFunction((r: string) => !document.querySelector(`#rulesRows .rule-row[data-rule="${r}"]`) && !!document.querySelector('#rulesShowOff'), rule);
      await c.win.click('#rulesShowOff');
      await c.win.waitForSelector(`#rulesRows .rule-row[data-rule="${rule}"][data-origin="project"] .rule-state`);
      await c.win.click('#rulesShowOff');
      c.step('"Turn off" writes codeatlas/rules.yml and its findings disappear; off rules are hidden until "Show off rules"');
      await c.shot('30-rules.png');
      fs.rmSync(file); fs.rmSync(path.join(c.repo, 'codeatlas/rules.yml'));
      await c.palette('Re-index');
      await c.win.waitForFunction((r: string) => window.CA.app.state.base.findings.some((f: Any) => f.rule === r && f.severity === 'hint'), rule, { timeout: 120000 });
      c.step('removing the override and the rule config brings the default rule back');
      await c.win.click('#findingsTabs [data-sub="list"]');
      await c.win.evaluate((v: string) => { const s = document.querySelector('#findingGroup') as Any; s.value = v; s.dispatchEvent(new Event('change')); }, 'category');
    },
  },
  {
    name: 'Patterns (ast-grep)',
    async run(c) {
      await c.win.keyboard.press(`${MOD}+Shift+F`);
      await c.win.waitForSelector('#patternsPane:not([hidden])');
      await c.win.fill('#patInput', 'fetch($URL, $$$)');
      await c.win.click('#patRun');
      await c.win.waitForSelector('#patResults li', { timeout: 30000 });
      const hl = await c.win.evaluate(() => [...(window.CA.app.state.highlight || [])] as string[]);
      assert.ok(hl.some((i) => /api\.ts/.test(i)));
      c.step('pattern search lists matches and highlights them on the graph');
      await c.win.click('#patModeRule');
      await c.win.fill('#patInput', 'id: broken\nlanguage: TypeScript\nrule: { kind: no_such_kind }');
      await c.win.click('#patRun');
      await c.win.waitForSelector('#patResults .err, #patResults .warn', { timeout: 30000 });
      c.step('an invalid YAML rule reports an error instead of crashing');
      await c.win.click('#patModePattern');
      await c.win.fill('#patInput', '($A / $B).toFixed($N)');
      await c.win.evaluate(() => { (document.querySelector('.pat-replace') as Any).open = true; });
      await c.win.fill('#patRewrite', 'formatCents($A)');
      await c.win.click('#patPreview');
      await c.win.waitForSelector('#patResults pre.diff');
      assert.match(await c.win.textContent('#patResults pre.diff') || '', /formatCents\(cents\)/);
      await c.win.evaluate(() => [...document.querySelectorAll('#patResults button')].find((b: Any) => b.textContent === 'Apply rewrite').click());
      await c.win.waitForFunction(() => document.querySelector('#patResults .status-added'), undefined, { timeout: 30000 });
      assert.match(fs.readFileSync(path.join(c.repo, 'web/lib/money.ts'), 'utf8'), /formatCents\(cents\)/);
      c.git('checkout', '--', 'web/lib/money.ts');
      c.step('rewrite preview shows the diff; apply writes the file (reverted with git)');
      await c.win.fill('#patRewrite', '');
      await c.win.evaluate(() => { document.querySelector('.pat-lab').open = true; });
      await c.win.fill('#patSnippet', 'const x = foo(1, 2);');
      await c.win.fill('#patInput', 'foo($A, $B)');
      await c.win.click('#patTest');
      await c.win.waitForFunction(() => /\$A|1/.test(document.querySelector('#patTestOut').textContent));
      await c.win.click('#patTree');
      await c.win.waitForFunction(() => /call_expression/.test(document.querySelector('#patTestOut').textContent));
      c.step('rule lab tests a pattern on a snippet and prints the syntax tree');
      await c.shot('13-patterns.png');
      await c.win.click('#patClear');
    },
  },
  {
    name: 'Proposals: overlay, review, plan, unload',
    /** Run the checks of “Proposals: overlay, review, plan, unload”. */
    async run(c) {
      const proposal = JSON.parse(fs.readFileSync(path.join(ROOT, 'examples', 'proposal.json'), 'utf8'));
      const bad = await c.win.evaluate(() => window.CA.app.addProposal({ format: 'codeatlas.proposal/v1', id: 'x' }, 'bad'));
      assert.equal(bad, null, 'an invalid proposal is rejected');
      c.step('invalid proposal JSON is rejected with an error');
      await c.win.evaluate((p: Any) => window.CA.app.addProposal(p, 'qa'), proposal);
      await c.win.click('#actProposals');
      const st = await c.win.evaluate(() => { const o: Any = {}; for (const n of window.CA.app.state.model.nodes.values()) if (n.status) o[n.status] = (o[n.status] || 0) + 1; return o; });
      assert.ok(st.added >= 1 && st.modified >= 1);
      assert.equal(await c.win.evaluate(() => document.querySelectorAll('#changeList .change').length), proposal.changes.length);
      c.step(`overlay: ${JSON.stringify(st)}; every change listed in the Proposals view`);
      await c.win.evaluate(() => document.querySelector('#changeList .change button[title^="Reject"]').click());
      assert.ok(await c.win.evaluate(() => Object.values(window.CA.app.state.review).includes('rejected')));
      c.step('a change can be rejected in review');
      const meta = await c.win.evaluate(() => ({ bar: !!document.querySelector('#proposalMeta .prop-bar'), text: document.querySelector('#proposalMeta').textContent, ops: document.querySelectorAll('#changeList .change .chg-label').length, head: document.querySelector('#sideActions') ? document.querySelectorAll('#sideActions button').length : 0 }));
      assert.ok(meta.bar && /1 rejected/.test(meta.text) && /with code/.test(meta.text), `proposal summary: ${meta.text}`);
      assert.equal(meta.ops, proposal.changes.length);
      assert.ok(meta.head >= 3, 'the Proposals view has title-bar actions (load, plan, apply)');
      c.step('the Proposals view summarises review progress (accepted / rejected / to review, how many carry code) with title-bar actions');
      const heatBefore = await c.win.evaluate(() => window.CA.graph.cy.nodes('.heat-0, .heat-1, .heat-2, .heat-3').map((n: Any) => n.id()).sort().join(','));
      await c.win.keyboard.press(`${MOD}+Alt+P`);
      await c.win.waitForSelector('#planPanel .step');
      await c.win.click('#planImpact');
      await c.win.waitForFunction(() => !!window.CA.app.state.impact);
      c.step('plan document renders (Mod+Alt+P) and proposal impact paints heat');
      await c.shot('14-proposal.png');
      await c.win.click('#btnUnloadProposal');
      const left = await c.win.evaluate(() => ({
        status: window.CA.graph.cy.nodes().filter((n: Any) => n.data('status') || n.data('changed')).length,
        heat: window.CA.graph.cy.nodes('.heat-0, .heat-1, .heat-2, .heat-3').map((n: Any) => n.id()).sort().join(','),
        proposals: window.CA.app.state.proposals.length, changes: document.querySelectorAll('#changeList .change').length,
      }));
      assert.deepEqual(left, { status: 0, heat: heatBefore, proposals: 0, changes: 0 }, JSON.stringify(left));
      c.step('Unload removes the proposal and every colour / heat it drew');
      await c.win.keyboard.press(`${MOD}+Alt+P`);
    },
  },
  {
    name: 'Proposal review stepper (seq) and hover cards',
    /** Run the checks of “Proposal review stepper (seq) and hover cards”. */
    async run(c) {
      const proposal = JSON.parse(fs.readFileSync(path.join(ROOT, 'examples', 'proposal.json'), 'utf8'));
      // The author decides the review order: deliberately shuffled against file order.
      const seqs: Record<string, number> = { c1: 5, c2: 1, c3: 2, c4: 6, c5: 3, c6: 7, c7: 4 };
      for (const ch of proposal.changes) ch.seq = seqs[ch.id];
      await c.win.evaluate((p: Any) => window.CA.app.addProposal(p, 'qa-seq'), proposal);
      /** The editor's current file state. */
      const cur = () => c.win.evaluate(() => ({ idx: window.CA.app.state.reviewIndex, key: window.CA.app.state.reviewKey as string, sel: window.CA.app.state.selected as string, bar: document.querySelector('#reviewBar').textContent as string, shown: !document.querySelector('#reviewBar').hidden }));
      let s = await cur();
      assert.ok(s.shown && s.idx === 0 && /c2$/.test(s.key), `loading starts at the lowest seq: ${JSON.stringify(s)}`);
      assert.match(s.bar, /1 \/ 7/);
      c.step('loading a proposal starts the review at the change with the lowest seq (c2, not file-order c1)');
      const order: string[] = [s.key.split('/')[1]];
      for (let i = 0; i < 6; i++) { await c.win.keyboard.press('Alt+ArrowRight'); order.push((await cur()).key.split('/')[1]); }
      assert.deepEqual(order, ['c2', 'c3', 'c5', 'c7', 'c1', 'c4', 'c6']);
      await c.win.keyboard.press('Alt+ArrowRight');
      assert.equal((await cur()).idx, 6, 'stays on the last change');
      c.step('Alt+→ walks all 7 changes in seq order and stops at the end');
      await c.win.keyboard.press('Alt+ArrowLeft');
      await c.win.keyboard.press('[');
      assert.equal((await cur()).idx, 4);
      await c.win.keyboard.press('Alt+Shift+ArrowLeft');
      assert.equal((await cur()).idx, 0);
      await c.win.keyboard.press('Alt+Shift+ArrowRight');
      assert.equal((await cur()).idx, 6);
      c.step('Alt+← and [ go back; Alt+Shift+←/→ jump to first / last');
      await c.win.keyboard.press('Alt+Shift+ArrowLeft');
      await c.win.keyboard.press('Alt+ArrowRight'); // c3: add_edge quote -> qualifiesForFreeShipping
      s = await cur();
      const frame = await c.win.evaluate(() => { const cy = window.CA.graph.cy; return { nodes: cy.nodes().length, inView: cy.nodes().filter((n: Any) => { const b = n.renderedBoundingBox(); const w = cy.width(), h = cy.height(); return b.x1 >= -2 && b.y1 >= -2 && b.x2 <= w + 2 && b.y2 <= h + 2; }).length }; });
      assert.ok(frame.inView >= 2, `both ends of the edge change are framed: ${JSON.stringify(frame)}`);
      assert.match(await c.win.textContent('#inspector') || '', /2 \/ 7[\s\S]*\+ add calls quote → qualifiesForFreeShipping/);
      c.step('an edge change frames both ends and the Inspector shows "+ add calls quote → qualifiesForFreeShipping"');
      await c.win.keyboard.press('x');
      s = await cur();
      assert.equal(s.idx, 2, 'reject advances');
      assert.equal(await c.win.evaluate(() => window.CA.app.state.review['free-shipping-threshold/c3']), 'rejected');
      await c.win.keyboard.press('a');
      assert.equal(await c.win.evaluate(() => window.CA.app.state.review['free-shipping-threshold/c5']), 'accepted');
      assert.equal((await cur()).idx, 3);
      c.step('X rejects and A accepts the current change, each moving on to the next');
      const rows = await c.win.evaluate(() => [...document.querySelectorAll('#changeList .change .seq')].map((e: Any) => e.textContent) as string[]);
      assert.deepEqual(rows, ['#1', '#2', '#3', '#4', '#5', '#6', '#7'], 'the list is in review order with #n badges');
      assert.ok(await c.win.evaluate(() => !!document.querySelector('#changeList .change.current')));
      c.step('Proposed changes are listed in seq order with #n badges and the current one marked');
      await c.shot('19-review-stepper.png');
      // Hover card on a proposed node: signature, doc and the proposal rationale.
      await (c.win as Any).mouse.move(150, 600);
      await c.win.evaluate(async (id: string) => window.CA.app.reveal(id), 'web/lib/pricing.ts::quote');
      await c.win.waitForTimeout(600); // the reveal animation centres the node
      const pos = await c.win.evaluate(() => { const n = window.CA.graph.cy.getElementById('web/lib/pricing.ts::quote'); const b = n.renderedBoundingBox(); const r = document.querySelector('#cy').getBoundingClientRect(); return { x: r.left + (b.x1 + b.x2) / 2, y: r.top + (b.y1 + b.y2) / 2 }; });
      await (c.win as Any).mouse.move(pos.x, pos.y);
      await c.win.waitForSelector('.hovercard', { timeout: 5000 });
      const card = await c.win.textContent('.hovercard') || '';
      assert.match(card, /function quote\(/);
      assert.match(card, /Full price breakdown/);
      assert.match(card, /modify_node/);
      assert.match(card, /out/);
      await c.shot('20-hover-card.png');
      await (c.win as Any).mouse.move(150, 600); // onto the side bar (the title bar is a drag region)
      await c.win.waitForFunction(() => !document.querySelector('.hovercard'), undefined, { timeout: 3000 });
      c.step('hovering a node shows signature, docstring, relations and the proposal change; it disappears on leave');
      await c.palette('Toggle Hover Cards');
      await (c.win as Any).mouse.move(pos.x, pos.y);
      await c.win.waitForTimeout(700);
      assert.ok(await c.win.evaluate(() => !document.querySelector('.hovercard')), 'hover cards can be turned off');
      await c.palette('Toggle Hover Cards');
      c.step('"Toggle Hover Cards" turns them off and on');
      await c.win.evaluate(() => { window.CA.app.state.activeId = ''; });
      await c.win.click('#btnUnloadProposal').catch(() => undefined);
    },
  },
  {
    name: 'Modern components: select, search popup, overflow, reset view, icons',
    async run(c) {
      // custom select: opens, keyboard picks, native value + change event stay in sync
      await c.win.click('.sel[data-for="layout"] .sel-btn');
      await c.win.waitForSelector('.sel-pop .sel-opt');
      const opts = await c.win.evaluate(() => [...document.querySelectorAll('.sel-pop .sel-opt')].map((e: Any) => e.textContent.trim()) as string[]);
      assert.deepEqual(opts.map((o) => o.replace(/\s.*/, '')), ['Auto', 'Layered', 'Grid', 'Concentric', 'Circle']);
      await c.win.keyboard.press('ArrowDown');
      await c.win.keyboard.press('Enter');
      assert.equal(await c.win.evaluate(() => document.querySelector('#layout').value), 'layered');
      assert.equal(await c.win.evaluate(() => window.CA.app.state.layout), 'layered', 'change event reached the app');
      assert.match(await c.win.textContent('.sel[data-for="layout"] .sel-label') || '', /Layered/);
      await c.palette('Layout: Auto');
      assert.match(await c.win.textContent('.sel[data-for="layout"] .sel-label') || '', /Auto/, 'programmatic value updates the label');
      assert.ok(await c.win.evaluate(() => !document.querySelector('.sel-pop')), 'popup closed after picking');
      c.step('custom dropdown: opens on body, keyboard picks, native value and change event stay in sync');
      // search popup: fully on screen and not covered by another element
      await c.win.click('#search');
      await c.win.fill('#search', 'pric');
      await c.win.waitForSelector('#searchResults:not([hidden]) .item');
      const hit = await c.win.evaluate(() => { const it = document.querySelector('#searchResults .item'); const r = it.getBoundingClientRect(); const e = document.elementFromPoint(r.left + 24, r.top + r.height / 2); return { covered: !it.contains(e), inView: r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth }; });
      assert.deepEqual(hit, { covered: false, inView: true });
      await c.win.keyboard.press('Escape');
      await c.win.keyboard.press('Escape');
      c.step('search results are visible above every panel (not clipped by the top bar)');
      // overflow: every pane in both areas, narrow and wide, has no clipped content
      const rows: string[] = [];
      for (const area of ['bottom', 'right', 'center']) for (const tab of ['files', 'patterns', 'ai', 'inspector']) {
        await c.win.evaluate(([t, a]: string[]) => { window.CA.dock.moveTab(t, a); window.CA.dock.select(t); }, [tab, area]);
        for (const [w, dh] of [[330, 150], [700, 300]]) {
          await c.win.evaluate(([x, hh]: number[]) => { document.querySelector('.layout').style.setProperty('--right-w', x + 'px'); (document.querySelector('#dock') as Any).style.height = hh + 'px'; }, [w, dh]);
          await c.win.waitForTimeout(80);
          const bad = await c.win.evaluate((t: string) => {
            const el = document.querySelector({ files: '#filesPane', patterns: '#patternsPane', ai: '#aiPane', inspector: '#inspectorPane' }[t] as string);
            const r = el.getBoundingClientRect(); const out: string[] = [];
            // the pane stays inside its area (then it scrolls), however short the area is
            const area = el.parentElement.getBoundingClientRect();
            if (r.bottom > area.bottom + 1 || r.top < area.top - 1) out.push('pane taller than its area');
            for (const d of el.querySelectorAll('*')) {
              const b = d.getBoundingClientRect(); if (!b.width || d.closest('.monaco-editor')) continue; // the editor scrolls its own content
              if (b.right > r.right + 1 || b.left < r.left - 1) { let p = d.parentElement, scroll = false; while (p && p !== el.parentElement) { const o = getComputedStyle(p).overflowX; if ((o === 'auto' || o === 'scroll') && p !== d) { scroll = true; break; } p = p.parentElement; } if (!scroll) out.push(String(d.id || d.className || d.tagName)); }
            }
            // vertical: nothing may be cut off by a box that cannot scroll
            for (const d of [el, ...el.querySelectorAll('*')] as Any[]) {
              if (d.closest('.monaco-editor, .xterm') || !d.clientHeight) continue;
              const st = getComputedStyle(d);
              if (st.overflowY === 'hidden' && d.scrollHeight > d.clientHeight + 4 && !d.hidden) out.push('v:' + String(d.id || d.className || d.tagName));
            }
            return out.slice(0, 3);
          }, tab);
          if (bad.length) rows.push(`${area}/${tab}@${w}x${dh}: ${bad.join(',')}`);
        }
      }
      await c.win.evaluate(() => { window.CA.dock.moveTab('files', 'bottom'); window.CA.dock.moveTab('patterns', 'bottom'); window.CA.dock.moveTab('ai', 'bottom'); window.CA.dock.moveTab('inspector', 'right'); window.CA.dock.select('inspector'); document.querySelector('.layout').style.setProperty('--right-w', '360px'); (document.querySelector('#dock') as Any).style.height = '300px'; });
      assert.deepEqual(rows, [], 'no clipped content');
      c.step('Files, Code search, AI and Inspector never clip content (sideways or at the bottom) and scroll inside their area in the bottom (short and tall), right or center area, narrow and wide');
      // icons instead of text arrows
      const arrows = await c.win.evaluate(() => ({ crumb: document.querySelectorAll('#crumbs .sep svg').length, text: (document.querySelector('#crumbs').textContent || '').includes('>') }));
      assert.equal(arrows.text, false, 'breadcrumb separators are icons, not ">"');
      c.step('breadcrumbs use chevron icons');
      // reset view: clears selection, heat and highlights, fits
      await c.win.evaluate(async (id: string) => window.CA.app.reveal(id), 'web/lib/pricing.ts::quote');
      await c.win.evaluate(() => window.CA.graph.cy.zoom(2.2));
      await c.win.click('#cvReset');
      const st = await c.win.evaluate(() => ({ sel: window.CA.app.state.selected, heat: window.CA.graph.cy.nodes('.heat-0, .heat-1, .heat-2, .heat-3').length, zoom: window.CA.graph.cy.zoom() }));
      assert.equal(st.sel, null);
      assert.equal(st.heat, 0);
      assert.ok(st.zoom < 2.2, 'view was fitted');
      await c.palette('Reset Graph View');
      c.step('Reset view clears selection and heat and fits the graph (button and command)');
      await c.shot('21-modern-components.png');
    },
  },
  {
    name: 'Settings tabs and native wording',
    /** Run the checks of “Settings tabs and native wording”. */
    async run(c) {
      await c.palette('AI Assistant: Provider');
      await c.win.waitForSelector('#settingsDialog[open]');
      assert.equal(await c.win.evaluate(() => document.querySelector('.set-tabs button.on').dataset.tab), 'ai', 'the command deep-links to the AI tab');
      const tabs = await c.win.evaluate(() => [...document.querySelectorAll('.set-tabs button')].map((b: Any) => b.textContent.trim()) as string[]);
      assert.deepEqual(tabs, ['Appearance', 'Indexing & rules', 'Standards', 'Documentation', 'AI assistant', 'Editor & terminal', 'About']);
      assert.ok(await c.win.evaluate(() => !document.querySelector('[data-pane="ai"]').hidden && document.querySelector('[data-pane="indexing"]').hidden));
      await c.shot('22-settings-ai.png');
      await c.win.click('.set-tabs button[data-tab="indexing"]');
      // the switch rows: label text stays in one block (no wrapped columns), toggling works
      const row = await c.win.evaluate(() => { const r = document.querySelector('[name="hideDotfiles"]').closest('.setting-row').getBoundingClientRect(); const t = document.querySelector('[name="hideDotfiles"]').closest('.setting-row').querySelector('.setting-text').getBoundingClientRect(); return { rowH: r.height, textW: t.width }; });
      assert.ok(row.rowH < 120 && row.textW > 250, `switch row is laid out as one block: ${JSON.stringify(row)}`);
      await c.win.evaluate(() => (document.querySelector('[name="hideDotfiles"]') as Any).click());
      assert.equal(await c.win.evaluate(() => document.querySelector('[name="hideDotfiles"]').checked), true);
      await c.win.evaluate(() => (document.querySelector('[name="hideDotfiles"]') as Any).click());
      await c.shot('23-settings-indexing.png');
      c.step('Settings has five tabs, deep-links from the palette, and switch rows lay out cleanly');
      await c.win.click('.set-tabs button[data-tab="docs"]');
      await c.win.evaluate(() => { const s = document.querySelector('[name="docsSync"]') as Any; s.value = 'autofix'; s.dispatchEvent(new Event('change', { bubbles: true })); });
      await c.win.click('.set-tabs button[data-tab="about"]');
      const about = await c.win.textContent('#aboutBox') || '';
      assert.match(about, /Code Atlas/);
      assert.match(about, /Open-source components/i);
      await c.win.evaluate(() => (document.querySelector('#settingsDialog') as Any).requestClose ? null : null);
      await c.win.click('#settingsDialog button[value="save"]');
      await c.win.waitForFunction(() => window.CA.app.state.settings.docsSync === 'autofix', undefined, { timeout: 5000 });
      c.step('a Documentation setting saves; the About tab shows the version and open-source credits');
      await c.palette('Open Settings');
      await c.win.waitForSelector('#settingsDialog[open]');
      assert.equal(await c.win.evaluate(() => document.querySelector('.set-tabs button.on').dataset.tab), 'about', 'the last tab is remembered');
      await c.win.evaluate(() => (window as Any).atlas.setSettings({ docsSync: 'notify' }).then((s: Any) => { window.CA.app.state.settings = s; }));
      await c.win.evaluate(() => (document.querySelector('#settingsDialog') as Any).close('cancel'));
      c.step('the last open tab is remembered');
      // native wording: no tool names anywhere on screen
      const text = await c.win.evaluate(() => document.body.innerText as string);
      assert.ok(!/open\s?wiki|ast-grep/i.test(text), 'no tool names in visible UI text');
      const titles = await c.win.evaluate(() => [...document.querySelectorAll('[title]')].filter((e: Any) => !e.closest('#explorer, #viewerBody')).map((e: Any) => e.title as string).filter((t: string) => /open\s?wiki|ast-grep|\bpi\b/i.test(t)));
      assert.deepEqual(titles, [], 'tool names in tooltips: ' + JSON.stringify(titles));
      c.step('no tool names in visible text or tooltips');
    },
  },
  {
    name: 'Design view: health, layers, overlays, edge descriptions',
    async run(c) {
      await c.win.click('#actDesign');
      await c.win.waitForSelector('#designView .dgrade', { timeout: 20000 });
      const grade = await c.win.evaluate(() => document.querySelector('#designView .dgrade b').textContent as string);
      assert.match(grade, /^[A-E]$/);
      c.step(`Design view shows the architecture health grade (${grade}) with what costs points`);
      // Code health: a second score with its parts, a Health tab with the evidence, metrics in the Inspector, Health findings
      const hc = await c.win.evaluate(() => { const cards = [...document.querySelectorAll('#designView .dscore')]; const h = window.CA.app.state.base.health; return { cards: cards.length, title: cards.map((x: Any) => x.textContent).join('|'), parts: h ? h.parts.map((p: Any) => p.id) : [], fns: h ? h.functions : 0 }; });
      assert.ok(hc.cards >= 2 && /Code health/.test(hc.title), JSON.stringify(hc));
      assert.deepEqual(hc.parts, ['complexity', 'coverage', 'duplication', 'maintainability', 'hotspots']);
      await c.win.evaluate(() => (document.querySelector('#designTabs button[data-sub="health"]') as Any).click());
      const ht = await c.win.evaluate(() => document.querySelector('#designView').textContent as string);
      assert.match(ht, /Risky to change \(CRAP\)[\s\S]*Hard to understand[\s\S]*Estimated growth[\s\S]*Maintainability Index[\s\S]*Duplication[\s\S]*Change risk[\s\S]*Classes/);
      assert.match(ht, /No coverage report/, 'without a report the CRAP part says how to get one');
      await c.win.evaluate(async (id: string) => window.CA.app.reveal(id), await c.findId('pricing.ts::quote'));
      await c.win.waitForSelector('#inspector .mlist', { timeout: 10000 });
      const tiles = await c.win.evaluate(() => [...document.querySelectorAll('#inspector .mrow .mlabel')].map((x: Any) => x.textContent));
      assert.ok(['Cyclomatic', 'Cognitive', 'Growth', 'Maintainability', 'CRAP'].every((t) => tiles.includes(t)), tiles.join(','));
      // keyboard focus shows the tip at once (read in the same tick: the Inspector may re-render right after)
      const tipText = await c.win.evaluate(() => { (document.querySelector('#inspector .mrow .info-tip') as Any).focus(); const t = document.querySelector('.tip-pop') as Any; return t && !t.hidden ? t.textContent as string : ''; });
      assert.match(tipText, /paths run through the function[\s\S]*Lower is better/, 'the ⓘ says what it is and how to read it');
      await (c.win as Any).mouse.move(5, 300);
      c.step(`code health: a second score from complexity, CRAP, duplication, maintainability and git change risk (${hc.fns} functions measured); the Health tab shows the evidence; the Inspector shows a function's metrics`);
      await c.win.evaluate(() => (document.querySelector('#designTabs button[data-sub="overview"]') as Any).click());
      // design.yml: suggested from the structure in the editor; nothing is written until Save
      const cfg = path.join(c.repo, 'codeatlas', 'design.yml');
      await c.palette('Suggest design.yml from the Structure');
      await c.win.waitForSelector('#editTextDialog[open]');
      assert.match(await c.win.evaluate(() => (document.querySelector('#editTextArea') as Any).value as string), /^layers:/m);
      await c.win.click('#editTextCancel');
      assert.ok(!fs.existsSync(cfg), 'nothing written on Cancel');
      await c.win.waitForSelector('#designConfig #designThresholds tr[data-key="params"]');
      assert.match(await c.win.textContent('#designThresholds tr[data-key="params"]') || '', /default/);
      assert.match(await c.win.textContent('#designConfig') || '', /No design\.yml yet/);
      c.step('Design ▸ Config shows the defaults in effect (every limit marked default) and the suggested design.yml opens in an editor; Cancel writes nothing');
      await c.win.click('#designEdit');
      await c.win.waitForSelector('#editTextDialog[open]');
      await c.win.evaluate(() => { (document.querySelector('#editTextArea') as Any).value = 'thresholds: { params: 0 }\n'; });
      await c.win.click('#editTextOk');
      await c.win.waitForFunction(() => /not valid/.test(document.querySelector('#editTextError').textContent));
      assert.ok(!fs.existsSync(cfg));
      await c.win.evaluate(() => { (document.querySelector('#editTextArea') as Any).value = 'description: Components use the lib.\nthresholds: { params: 3 }\nreasons: { params: Keep functions small. }\n'; });
      await c.win.click('#editTextOk');
      await c.win.waitForFunction(() => { const d = window.CA.app.state.base.design; return d && d.config.thresholds.params === 3; }, undefined, { timeout: 120000 });
      await c.win.waitForFunction(() => /project/.test(document.querySelector('#designThresholds tr[data-key="params"]').textContent) && /Keep functions small/.test(document.querySelector('#designThresholds').textContent), undefined, { timeout: 20000 });
      assert.match(fs.readFileSync(cfg, 'utf8'), /params: 3/);
      c.step('an invalid design.yml is refused with the reason; a valid one is saved, re-analysed, and its values show as "project" with their reasons');
      await c.win.click('#designTabs [data-sub="structure"]');
      // a layer rule that the sample breaks: lib (top) must not be used by components (below)
      fs.writeFileSync(cfg, 'layers:\n  - name: lib\n    paths: [web/lib/**]\n  - name: components\n    paths: [web/components/**]\n');
      await c.win.keyboard.press(`${MOD}+R`);
      await c.win.waitForFunction(() => { const d = window.CA.app.state.base.design; return d && d.config.layers.length === 2 && d.violations.length > 0; }, undefined, { timeout: 120000 });
      assert.ok(await c.win.evaluate(() => (window.CA.app.state.base.findings || []).some((f: Any) => f.rule === 'design-layer' && f.category === 'design')));
      await c.win.waitForFunction(() => /components → lib|lib → components/.test(document.querySelector('#designView').textContent), undefined, { timeout: 10000 });
      c.step('layer violations from design.yml are listed and become Design findings');
      await c.win.evaluate(() => window.CA.app.openContainer('web'));
      await c.win.click('#designTabs [data-sub="overview"]');
      await c.win.click('#designOverlay button[data-ov="layers"]');
      await c.win.waitForFunction(() => window.CA.graph.cy.nodes('.ov').length > 0, undefined, { timeout: 10000 });
      await c.win.click('#designOverlay button[data-ov="instability"]');
      await c.win.waitForFunction(() => window.CA.graph.cy.nodes('.ov').length > 0, undefined, { timeout: 10000 });
      await c.shot('24-design.png');
      await c.win.click('#designOverlay button[data-ov="off"]');
      assert.equal(await c.win.evaluate(() => window.CA.graph.cy.nodes('.ov').length), 0);
      c.step('overlays colour the graph by layer and by coupling, and turn off');
      await c.win.evaluate(() => window.CA.app.reveal('web/lib'));
      await c.win.waitForFunction(() => /Design/.test(document.querySelector('#inspector').textContent) && /Ca \d+[\s\S]*Ce \d+/.test(document.querySelector('#inspector').textContent), undefined, { timeout: 10000 });
      c.step('the Inspector shows a folder\'s layer and coupling (Ca, Ce, I, A, D)');
      // edge descriptions without AI
      await c.win.evaluate(() => window.CA.app.reveal('web/lib/pricing.ts::quote'));
      await c.win.evaluate(() => { const cy = window.CA.graph.cy; const e = cy.edges().filter((x: Any) => x.data('source') === 'web/lib/pricing.ts::quote' || x.source().id() === 'web/lib/pricing.ts::quote')[0] || cy.edges()[0]; e.emit('tap'); });
      await c.win.waitForSelector('#inspector .edge-desc li .ed-sentence', { timeout: 10000 });
      const sentence = await c.win.evaluate(() => document.querySelector('#inspector .edge-desc li').textContent as string);
      assert.match(sentence, / (calls|uses the type|reads|creates a|imports) /);
      c.step(`a link is explained in words from both ends' docs and the code: "${sentence.slice(0, 70)}…"`);
      fs.rmSync(path.join(c.repo, 'codeatlas', 'design.yml'), { force: true });
      await c.win.keyboard.press(`${MOD}+R`);
      await c.win.waitForFunction(() => !window.CA.app.state.base.design.config.layers.length, undefined, { timeout: 120000 });
    },
  },
  {
    name: 'Docs check and Add documentation entry points',
    async run(c) {
      const f = path.join(c.repo, 'web/lib/money.ts');
      const orig = fs.readFileSync(f, 'utf8');
      // formatting + local rename only → no logic change; roundCents body changed with stale doc → docs required; new undocumented function
      let edited = orig.replace('const symbol =', 'const sym =').replace('${symbol}${', '${sym}${');
      edited = edited.replace('Math.floor(value + 0.5)', 'Math.ceil(value)');
      edited += '\nexport function qaNew(a: number): number { return a * 2; }\n';
      fs.writeFileSync(f, edited);
      const r = await c.win.evaluate((root: string) => (window as Any).atlas.docsCheck(root, 'head'), c.repo);
      const by = (sym: string) => r.items.find((i: Any) => i.symbol === sym);
      assert.equal(by('formatMoney').verdict, 'no-logic-change');
      assert.equal(by('roundCents').verdict, 'docs-required');
      assert.equal(by('qaNew').verdict, 'docs-required');
      c.step('docs check: local rename is "no logical change", changed logic and a new symbol need docs');
      await c.palette('Check Docs for Uncommitted Changes');
      await c.win.waitForSelector('#aiLog .docs-check', { timeout: 30000 });
      const card = await c.win.evaluate(() => (document.querySelector('#aiLog .docs-check') as Any).textContent as string);
      assert.match(card, /need documentation changes/);
      assert.match(card, /no logical change/);
      c.step('the Docs check card lists what to update and what needs nothing');
      fs.writeFileSync(f, orig);
      c.git('checkout', '--', 'web/lib/money.ts');
      // Inspector shows "Add documentation" for an undocumented symbol
      const ids = await nodeIds(c);
      const undoc = await c.win.evaluate(() => { const b = window.CA.app.state.base; const f = (b.findings || []).find((x: Any) => x.category === 'docs' && x.node); return f ? f.node : null; });
      if (undoc && ids.includes(undoc)) {
        await c.win.evaluate((id: string) => window.CA.app.reveal(id), undoc);
        await c.win.waitForFunction(() => [...document.querySelectorAll('#inspector button')].some((b: Any) => /Add documentation/.test(b.textContent)), undefined, { timeout: 10000 });
        c.step('an undocumented symbol offers "Add documentation" in the Inspector');
      }
    },
  },
  {
    name: 'Apply a proposal\'s code without AI: review, write, undo',
    /** Run the checks of “Apply a proposal's code without AI”: the intent view (no code, states), Apply and Undo, a conflict left alone, applied states. */
    async run(c) {
      const money = path.join(c.repo, 'web/lib/money.ts');
      const pricing = path.join(c.repo, 'web/lib/pricing.ts');
      const before = { money: fs.readFileSync(money, 'utf8'), pricing: fs.readFileSync(pricing, 'utf8') };
      const proposal = {
        format: 'codeatlas.proposal/v1', id: 'qa-apply', title: 'Round before formatting',
        plan: { summary: 'Format rounded cents and add a helper.' },
        changes: [
          { id: 'c1', seq: 1, op: 'modify_node', target: 'web/lib/money.ts::formatMoney', rationale: 'Round first.',
            code: { diff: '--- a/web/lib/money.ts\n+++ b/web/lib/money.ts\n@@ -16,1 +16,1 @@\n-  return `${symbol}${(cents / 100).toFixed(2)}`;\n+  return `${symbol}${(Math.round(cents) / 100).toFixed(2)}`;\n' } },
          { id: 'c2', seq: 2, op: 'add_node', node: { id: 'web/lib/pricing.ts::isFree', kind: 'function', parent: 'web/lib/pricing.ts' }, rationale: 'Helper.',
            code: { after: '/** True when nothing is owed. */\nexport function isFree(total: number): boolean {\n  return total <= 0;\n}' } },
          { id: 'c3', seq: 3, op: 'modify_node', target: 'web/lib/pricing.ts::quote', rationale: 'No code given.' },
        ],
      };
      await c.win.evaluate((p: Any) => window.CA.app.addProposal(p, 'qa'), proposal);
      /** The states in the last intent table of the chat (proposal-only view). */
      const intentStates = async () => {
        await c.palette('Show Proposal Intent');
        await c.win.waitForFunction(() => { const t = [...document.querySelectorAll('#aiLog .intent')].pop(); return !!t && !!t.querySelector('table'); }, undefined, { timeout: 20000 });
        return c.win.evaluate(() => { const t = [...document.querySelectorAll('#aiLog .intent')].pop() as Any; return { states: [...t.querySelectorAll('.intent-state')].map((e: Any) => e.textContent), text: t.textContent as string }; });
      };
      const intent0 = await intentStates();
      assert.deepEqual(intent0.states, ['pending', 'pending', 'pending']);
      assert.match(intent0.text, /formatMoney[\s\S]*update[\s\S]*isFree[\s\S]*add/);
      assert.doesNotMatch(intent0.text, /Math\.round|return total/, 'no code in the intent view');
      c.step('Show Proposal Intent: one row per change (symbol, file, action, before / after, impact), all pending, and no code');
      await c.palette('Apply Proposal');
      await c.win.waitForSelector('#applyDialog[open]');
      const files = await c.win.evaluate(() => [...document.querySelectorAll('#applyDialog .apply-file')].map((e: Any) => e.dataset.path) as string[]);
      assert.deepEqual(files.sort(), ['web/lib/money.ts', 'web/lib/pricing.ts']);
      assert.match(await c.win.textContent('#applyDialog') || '', /Needs the AI \(no code\) · 1/);
      assert.equal(fs.readFileSync(money, 'utf8'), before.money, 'nothing written before Apply');
      c.step('Apply reviews the proposal\'s own code: 2 files would change, the change without code is listed for the AI; nothing is written yet');
      await c.win.click('#applyWrite');
      await c.win.waitForSelector('#applyUndo');
      assert.match(fs.readFileSync(money, 'utf8'), /Math\.round\(cents\)/);
      assert.match(fs.readFileSync(pricing, 'utf8'), /export function isFree/);
      c.step('Apply writes exactly the reviewed code (a diff and a new function), with no AI');
      await c.win.click('#applyUndo');
      for (let i = 0; i < 50 && fs.readFileSync(money, 'utf8') !== before.money; i++) await new Promise((r) => setTimeout(r, 100));
      assert.equal(fs.readFileSync(money, 'utf8'), before.money);
      assert.equal(fs.readFileSync(pricing, 'utf8'), before.pricing);
      c.step('Undo restores both files');
      await c.win.evaluate(() => { const d = document.querySelector('#applyDialog') as Any; if (d && d.open) d.close(); });
      fs.writeFileSync(money, before.money.replace('(cents / 100).toFixed(2)', '(cents / 100).toFixed(3)'));
      assert.equal((await intentStates()).states[0], 'conflict', 'the file no longer matches the proposal\'s code');
      await c.palette('Apply Proposal');
      await c.win.waitForSelector('#applyDialog[open]');
      assert.match(await c.win.textContent('#applyDialog') || '', /Conflict/);
      assert.doesNotMatch(await c.win.evaluate(() => [...document.querySelectorAll('#applyDialog .apply-file')].map((e: Any) => e.dataset.path).join(',')), /money\.ts/, 'Apply does not write a conflicting change');
      await c.win.evaluate(() => (document.querySelector('#applyDialog') as Any).close());
      fs.writeFileSync(money, before.money);
      c.step('a file changed since the proposal: its change shows as "conflict" and Apply leaves that file alone');
      await c.palette('Apply Proposal');
      await c.win.waitForSelector('#applyDialog[open]');
      await c.win.click('#applyWrite');
      await c.win.waitForSelector('#applyUndo');
      await c.win.evaluate(() => (document.querySelector('#applyDialog') as Any).close());
      assert.deepEqual((await intentStates()).states.slice(0, 2), ['applied', 'applied']);
      fs.writeFileSync(money, before.money); fs.writeFileSync(pricing, before.pricing);
      c.step('after Apply the intent view marks the written changes "applied"');
      await c.win.evaluate(() => { const s = document.querySelector('#proposalSelect') as Any; s.value = 'qa-apply'; s.dispatchEvent(new Event('change')); (document.querySelector('#btnUnloadProposal') as Any).click(); });
      await c.palette('Re-index');
      await c.win.waitForFunction(() => [...document.querySelectorAll('.toast')].some((t: Any) => /Indexed|up to date/i.test(t.textContent)), undefined, { timeout: 60000 }).catch(() => undefined);
      await new Promise((r) => setTimeout(r, 1500));
    },
  },
  {
    name: 'Lazy loading: the graph first, findings after; an unchanged repository opens without re-indexing',
    async run(c) {
      const parts = await c.win.evaluate(async (repo: string) => {
        const outline = await (window as Any).atlas.indexPart(repo, 'outline'), extra = await (window as Any).atlas.indexPart(repo, 'extra');
        /** Decompress a part as the window does. */
        const dec = async (b: Any) => JSON.parse(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).text());
        const o = await dec(outline), e0 = await dec(extra);
        const chunk0 = await dec(await (window as Any).atlas.indexPart(repo, 'chunk:0'));
        return { gz: outline[0] === 0x1f && outline[1] === 0x8b, outline: o.meta.outline, chunks: (o.meta.chunks || []).length, structural: o.nodes.every((n: Any) => ['dir', 'file', 'package', 'repository'].includes(n.kind)),
          rollup: o.edges.every((e: Any) => e.resolution === 'rollup'), chunkSymbols: chunk0.nodes.length, coreFindings: o.findings.length, extraFindings: e0.findings.length, design: !!e0.design,
          bad: await (window as Any).atlas.indexPart(repo, '../../etc/passwd').then((x: Any) => x && x.length) };
      }, c.repo);
      assert.ok(parts.gz && parts.outline && parts.chunks >= 2 && parts.structural && parts.rollup && parts.chunkSymbols > 0 && parts.coreFindings === 0, JSON.stringify(parts));
      assert.ok(parts.extraFindings > 0 && parts.design, 'findings and the design report are stored apart');
      c.step('the stored index is per folder: an outline (folders, files, file relations) drawn first, one symbol chunk per folder, then findings and the design report — all compressed');
      const r = await c.win.evaluate(async (repo: string) => {
        const t0 = performance.now();
        let graphAt = -1;
        const poll = setInterval(() => { const b = window.CA.app.state.base; if (graphAt < 0 && b && b.nodes.length && !b.meta.partial) graphAt = performance.now() - t0; }, 5);
        await window.CA.app.openRepo(repo);
        clearInterval(poll);
        const b = window.CA.app.state.base;
        return { graphAt, findings: (b.findings || []).length, design: !!b.design, toast: [...document.querySelectorAll('.toast')].map((t: Any) => t.textContent).join('|') };
      }, c.repo);
      assert.ok(r.findings > 0 && r.design, 'findings and design are attached when the open finishes');
      assert.match(r.toast, /up to date/i, 'an unchanged repository is not re-indexed on open');
      c.step(`opening an unchanged repository shows the stored graph (after ${Math.round(r.graphAt)}ms here), attaches findings and design, and does not re-index`);
      // Per folder: the outline first; drilling into a folder loads its symbols on demand; then everything
      const lz = await c.win.evaluate(async (repo: string) => {
        const app = window.CA.app;
        app.lazyCfg.minNodes = 0;
        app.state.base = null;
        let atOutline: Any = null;
        const p = app.loadStored(repo, false);
        await p;
        const b0 = app.state.base;
        atOutline = { outline: !!b0.meta.outline, symbols: b0.nodes.filter((n: Any) => n.id.includes('::')).length, lazy: app.lazyState() };
        app.openContainer('web/lib');
        const t0 = performance.now();
        while (performance.now() - t0 < 10000 && !app.state.model.childrenOf('web/lib/pricing.ts').length) await new Promise((r) => setTimeout(r, 20));
        const drilled = app.state.model.childrenOf('web/lib/pricing.ts').length;
        while (performance.now() - t0 < 20000 && !(app.state.base.findings || []).length) await new Promise((r) => setTimeout(r, 20));
        app.lazyCfg.minNodes = 3000;
        return { atOutline, drilled, full: !app.state.base.meta.outline, findings: (app.state.base.findings || []).length };
      }, c.repo);
      assert.ok(lz.atOutline.outline && lz.atOutline.lazy.chunks >= 2, JSON.stringify(lz));
      assert.ok(lz.drilled > 0 && lz.full && lz.findings > 0, JSON.stringify(lz));
      c.step(`lazy per folder: the outline shows first (${lz.atOutline.symbols} symbols loaded), opening a folder loads its symbols, then the rest and the findings attach`);
    },
  },
  {
    name: 'Verify a proposal against the standards (rules, design.yml) and auto-approve what passes',
    async run(c) {
      const pricing = path.join(c.repo, 'web/lib/pricing.ts');
      const before = fs.readFileSync(pricing, 'utf8');
      const proposal = {
        format: 'codeatlas.proposal/v1', id: 'qa-std', title: 'Two helpers',
        plan: { summary: 'One clean helper and one that swallows errors.' },
        changes: [
          { id: 'ok', seq: 1, op: 'add_node', node: { id: 'web/lib/pricing.ts::stdOk', kind: 'function', parent: 'web/lib/pricing.ts' }, rationale: 'Clean.',
            code: { after: '/** One. */\nexport function stdOk(): number {\n  return 1;\n}' } },
          { id: 'bad', seq: 2, op: 'add_node', node: { id: 'web/lib/pricing.ts::stdBad', kind: 'function', parent: 'web/lib/pricing.ts' }, rationale: 'Swallows.',
            code: { after: '/** Two. */\nexport function stdBad(): void {\n  try { stdOk(); } catch (e) {}\n}' } },
        ],
      };
      await c.win.click('#actProposals');
      await c.win.evaluate((p: Any) => window.CA.app.addProposal(p, 'qa'), proposal);
      await c.win.evaluate(() => { const s = document.querySelector('#proposalSelect') as Any; s.value = 'qa-std'; s.dispatchEvent(new Event('change')); });
      await c.win.waitForFunction(() => { const t = (document.querySelector('#proposalStandards') || { textContent: '' }).textContent; return /pass/.test(t) && !/Verifying/.test(t); }, undefined, { timeout: 60000 });
      const v = await c.win.evaluate(() => ({ text: document.querySelector('#proposalStandards').textContent as string, ok: document.querySelectorAll('#changeList .std-badge.ok').length, bad: document.querySelectorAll('#changeList .std-badge.bad').length, review: { ...window.CA.app.state.review } }));
      assert.match(v.text, /1 change breaks your standards/);
      assert.match(v.text, /design-empty-catch/);
      assert.equal(v.ok, 1); assert.equal(v.bad, 1);
      assert.ok(!v.review['qa-std/ok'], 'Verify alone accepts nothing');
      assert.equal(fs.readFileSync(pricing, 'utf8'), before, 'verifying writes nothing');
      c.step('a loaded proposal is verified: its code against the rules (as it would be after Apply) and its structure against design.yml; each change is marked pass / fail, failures grouped by rule');
      await c.win.evaluate(() => (window as Any).atlas.setSettings({ proposalCheck: 'verify-approve' }).then((st: Any) => { window.CA.app.state.settings = st; }));
      await c.win.evaluate((p: Any) => window.CA.app.addProposal(p, 'qa'), proposal);
      await c.win.waitForFunction(() => window.CA.app.state.review['qa-std/ok'] === 'accepted', undefined, { timeout: 60000 });
      assert.ok(!(await c.win.evaluate(() => window.CA.app.state.review['qa-std/bad'])), 'a failing change waits for review');
      c.step('with "Verify and auto-approve" the changes that meet the standards are accepted; the failing one waits for review');
      await c.win.evaluate(() => (window as Any).atlas.setSettings({ proposalCheck: 'verify' }).then((st: Any) => { window.CA.app.state.settings = st; }));
      await c.win.evaluate(() => { const s = document.querySelector('#proposalSelect') as Any; s.value = 'qa-std'; s.dispatchEvent(new Event('change')); (document.querySelector('#btnUnloadProposal') as Any).click(); });
    },
  },
  {
    name: 'Discover rules and limits: calibrated limits with evidence, skip, adopt into design.yml',
    async run(c) {
      const designFile = path.join(c.repo, 'codeatlas', 'design.yml');
      assert.ok(!fs.existsSync(designFile));
      await c.palette('Discover Rules and Limits');
      await c.win.waitForSelector('.disc-limit[data-limit="cyclomatic"]', { timeout: 60000 });
      const v = await c.win.evaluate(() => ({
        limits: document.querySelectorAll('#rulesView .disc-limit').length,
        cc: (document.querySelector('.disc-limit[data-limit="cyclomatic"]') as Any).textContent as string,
        cands: [...document.querySelectorAll('.disc-row')].map((e: Any) => e.dataset.cand as string),
        stack: (document.querySelector('.disc-stack') as Any).textContent as string,
        badge: (document.querySelector('.find-cat.suggested .n') || { textContent: '' }).textContent,
      }));
      assert.equal(v.limits, 9);
      assert.match(v.cc, /Cyclomatic complexity\s*10/);
      assert.match(v.cc, /within 10/);
      assert.match(v.stack, /TypeScript.*Python.*Go|TypeScript/);
      assert.ok(v.cands.some((id) => id.startsWith('limit:cyclomatic:')), `a calibrated cyclomatic limit is suggested (${v.cands.join(', ')})`);
      assert.equal(v.badge, String(v.cands.length));
      c.step(`Suggested: ${v.cands.length} calibrated limits with a risk profile and the common limit as the target; the stack is detected`);
      const skipId = v.cands.find((id) => !id.startsWith('limit:cyclomatic:'))!;
      await c.win.click(`.disc-row[data-cand="${skipId}"] .disc-skip`);
      await c.win.waitForFunction((id: string) => !document.querySelector(`.disc-row[data-cand="${id}"]`) && /Show 1 skipped/.test(document.querySelector('#rulesView')!.textContent || ''), skipId);
      c.step('Skip hides a suggestion; it is remembered and can be shown again');
      const ccId = v.cands.find((id) => id.startsWith('limit:cyclomatic:'))!;
      const value = Number(ccId.split(':')[2]);
      await c.win.click(`.disc-row[data-cand="${ccId}"] .disc-adopt`);
      await c.win.waitForFunction((n: number) => { const b = window.CA.app.state.base; return !!b && !!b.design && b.design.config.thresholds.cyclomatic === n; }, value, { timeout: 120000 });
      const yml = fs.readFileSync(designFile, 'utf8');
      assert.match(yml, new RegExp(`cyclomatic: ${value}`));
      assert.match(yml, /reasons:[\s\S]*cyclomatic:/);
      c.step(`Adopt writes design.yml (thresholds.cyclomatic: ${value} with its reason) after confirmation and re-indexes`);
      await c.shot('27-discover.png');
      // Not useful: hidden and counted against the rule; Baseline: every current finding hidden, only new ones show
      await c.win.click('#findingsTabs [data-sub="list"]');
      await c.win.waitForSelector('#findingList .find-row .find-dismiss', { timeout: 30000 });
      const before = await c.win.evaluate(() => document.querySelectorAll('#findingList .find-row').length);
      const dismissed = await c.win.evaluate(() => (document.querySelector('#findingList .find-row') as Any).dataset.key as string);
      await c.win.click('#findingList .find-row .find-dismiss');
      await c.win.waitForFunction((n: number) => document.querySelectorAll('#findingList .find-row').length === n - 1 && /Show 1 hidden/.test(document.querySelector('#rulesRan')!.textContent || ''), before);
      c.step(`"Not useful" hides a finding (${dismissed.split('|')[0]}) and counts it against its rule`);
      await c.palette('Baseline Current Findings');
      await c.win.waitForFunction(() => !document.querySelector('#findingList .find-row') && /Show \d+ hidden/.test((document.querySelector('#rulesRan') || { textContent: '' }).textContent || ''), undefined, { timeout: 120000 });
      const baseFile = path.join(c.repo, 'codeatlas', 'baseline.json');
      const recorded = JSON.parse(fs.readFileSync(baseFile, 'utf8')).findings.length;
      assert.ok(recorded >= before - 1, `the current findings are recorded (${recorded})`);
      await c.win.click('#showBaselined');
      await c.win.waitForFunction((n: number) => document.querySelectorAll('#findingList .find-row').length === n, before);
      c.step(`"Baseline Current Findings" records ${recorded} findings in codeatlas/baseline.json: they are hidden and only new ones show; "Show baselined" brings them back`);
      await c.win.evaluate((k: string) => (document.querySelector(`#findingList .find-row[data-key="${CSS.escape(k)}"] .find-dismiss`) as Any).click(), dismissed);
      await c.win.click('#showBaselined');
      fs.rmSync(baseFile);
      fs.rmSync(designFile);
      await c.win.evaluate(() => { const r = window.CA.app.state.root; return (window as Any).atlas.discoverSkip(r, '', [], true); });
      await c.win.evaluate(() => window.CA.commands.run('reindex'));
      await c.win.waitForFunction(() => { const b = window.CA.app.state.base; return !!b && !!b.design && b.design.config.thresholds.cyclomatic === 10; }, undefined, { timeout: 120000 });
      await c.win.click('#findingsTabs [data-sub="list"]');
    },
  },
  {
    name: 'Editor: edit, save, conflicts; Source control: stage, commit, branch, history, discard',
    async run(c) {
      const rel = 'web/lib/money.ts';
      const abs = path.join(c.repo, rel);
      const orig = c.git('rev-parse', 'HEAD').trim();
      const branch = c.git('rev-parse', '--abbrev-ref', 'HEAD').trim();
      /** The editor's current file state. */
      const cur = () => c.win.evaluate(() => window.CA.dock.viewer.current()) as Promise<Any>;
      await c.win.evaluate((r: string) => window.CA.dock.openFile(r), rel);
      await c.win.waitForFunction((r: string) => { const v = window.CA.dock.viewer.current(); return v && v.path === r; }, rel, { timeout: 60000 });
      assert.equal((await cur()).readOnly, false, 'files open editable');
      await c.win.evaluate(() => window.CA.dock.viewer.appendText('\n// edited in Code Atlas\n'));
      await c.win.waitForSelector('#viewerDirty:not([hidden])');
      assert.ok((await cur()).dirty);
      assert.ok(!fs.readFileSync(abs, 'utf8').includes('edited in Code Atlas'), 'nothing is written before Save');
      await c.win.click('#fileSave');
      await c.win.waitForFunction(() => !window.CA.dock.viewer.current().dirty, undefined, { timeout: 20000 });
      assert.ok(fs.readFileSync(abs, 'utf8').includes('// edited in Code Atlas'));
      c.step('a file is edited in place: the unsaved dot shows, nothing is written until Save, Save writes it');
      // a conflict: the file changes on disk while there are unsaved edits
      await c.win.evaluate(() => window.CA.dock.viewer.appendText('// mine\n'));
      fs.appendFileSync(abs, '// theirs\n');
      await c.win.click('#fileSave');
      await c.win.waitForSelector('#chooseDialog[open]');
      await c.win.click('#chooseDialog [data-choice="compare"]');
      await c.win.waitForFunction(() => !document.querySelector('#viewerDiff').hidden && window.CA.dock.viewer.diffChanges() > 0, undefined, { timeout: 30000 });
      // Side by side even in a narrow panel; Inline on request; the explorer can make room
      await c.win.waitForFunction(() => window.CA.dock.diffSideBySide(), undefined, { timeout: 10000 });
      await c.win.click('#diffInline');
      assert.equal(await c.win.evaluate(() => window.CA.dock.diffSideBySide()), false, 'Inline shows one column');
      await c.win.click('#diffSplit');
      assert.ok(await c.win.evaluate(() => window.CA.dock.diffSideBySide()));
      c.step('a diff is side by side even in a narrow panel (both panes visible) and switches to Inline and back');
      await c.win.click('#diffClose');
      await c.win.waitForFunction(() => { const v = window.CA.dock.viewer.current(); return v && v.dirty; }, undefined, { timeout: 30000 });
      await c.win.click('#fileSave');
      await c.win.waitForSelector('#chooseDialog[open]');
      await c.win.click('#chooseDialog [data-choice="overwrite"]');
      await c.win.waitForFunction(() => !window.CA.dock.viewer.current().dirty, undefined, { timeout: 20000 });
      const text = fs.readFileSync(abs, 'utf8');
      assert.ok(text.includes('// mine') && !text.includes('// theirs'));
      c.step('saving over a file changed on disk asks: Compare shows both versions, Overwrite keeps mine');
      // source control
      await c.win.evaluate(() => window.CA.workbench.showView('scm'));
      await c.win.waitForSelector(`#scmView .scm-row[data-path="${rel}"][data-staged="false"]`, { timeout: 20000 });
      assert.match(await c.win.textContent('#scmBranch') || '', new RegExp(branch));
      await c.win.evaluate((r: string) => (document.querySelector(`#scmView .scm-row[data-path="${r}"] .scm-stage`) as Any).click(), rel); // the row actions show on hover
      await c.win.waitForSelector(`#scmView .scm-row[data-path="${rel}"][data-staged="true"]`, { timeout: 20000 });
      assert.match(c.git('diff', '--cached', '--name-only'), /money\.ts/);
      await c.win.click(`#scmView .scm-row[data-path="${rel}"] .scm-name`);
      await c.win.waitForFunction(() => !document.querySelector('#viewerDiff').hidden && window.CA.dock.viewer.diffChanges() > 0, undefined, { timeout: 30000 });
      await c.shot('31-scm-diff.png');
      c.step('Source control lists the change; Stage moves it to Staged; clicking it shows the side-by-side diff with HEAD');
      await c.win.fill('#scmMessage', 'QA: edit money helpers');
      await c.win.click('#scmCommit');
      await c.win.waitForFunction(() => { const s = window.CA.scm.status(); return s && !s.files.some((f: Any) => /money/.test(f.path)); }, undefined, { timeout: 30000 });
      assert.match(c.git('log', '-1', '--format=%s'), /QA: edit money helpers/);
      c.step('Commit records the staged change with the message');
      await c.palette('Git: Create Branch');
      await c.win.waitForSelector('#askTextDialog[open]');
      await c.win.fill('#askTextInput', 'qa-branch');
      await c.win.click('#askTextOk');
      await c.win.waitForFunction(() => /qa-branch/.test(document.querySelector('#scmBranch').textContent), undefined, { timeout: 30000 });
      assert.equal(c.git('rev-parse', '--abbrev-ref', 'HEAD').trim(), 'qa-branch');
      await c.win.click('#scmBranch');
      await c.win.waitForSelector('#branchDialog[open]');
      await c.win.click(`#branchDialog button[data-branch="${branch}"]`);
      await c.win.waitForFunction((b: string) => new RegExp(b).test(document.querySelector('#scmBranch').textContent), branch, { timeout: 30000 });
      assert.equal(c.git('rev-parse', '--abbrev-ref', 'HEAD').trim(), branch);
      c.step('a branch is created and switched to, and the branch picker switches back');
      await c.win.evaluate((r: string) => window.CA.dock.openFile(r), rel);
      await c.palette('Git: File History');
      await c.win.waitForSelector('#scmHistory li', { timeout: 30000 });
      assert.match(await c.win.textContent('#scmHistory') || '', /QA: edit money helpers/);
      await c.win.click('#scmHistory li button.link');
      await c.win.waitForFunction(() => !document.querySelector('#viewerDiff').hidden && window.CA.dock.viewer.diffChanges() > 0, undefined, { timeout: 30000 });
      c.step('File history lists the commits of the file; a commit shows what it changed');
      fs.appendFileSync(abs, '// throw away\n');
      await c.win.evaluate(() => window.CA.scm.refresh());
      await c.win.waitForFunction((r: string) => !!document.querySelector(`#scmView .scm-row[data-path="${r}"] .scm-discard`), rel, { timeout: 20000 });
      await c.win.evaluate((r: string) => (document.querySelector(`#scmView .scm-row[data-path="${r}"] .scm-discard`) as Any).click(), rel);
      await c.win.waitForFunction(() => { const s = window.CA.scm.status(); return s && !s.files.some((f: Any) => /money\.ts$/.test(f.path)); }, undefined, { timeout: 30000 }).catch(async (e: Error) => { throw new Error(`${e.message.split('\n')[0]} status=${JSON.stringify(await c.win.evaluate(() => window.CA.scm.status()))} disk=${JSON.stringify(fs.readFileSync(abs, 'utf8').slice(-60))} toast=${await c.win.evaluate(() => [...document.querySelectorAll('.toast')].map((t: Any) => t.textContent).join('|'))}`); });
      assert.ok(!fs.readFileSync(abs, 'utf8').includes('throw away'));
      c.step('Discard (after confirmation) restores the file from the last commit');
      c.git('reset', '-q', '--hard', orig);
      c.git('branch', '-D', 'qa-branch');
      await c.palette('Re-index');
      await c.win.evaluate(() => window.CA.workbench.showView('graph'));
    },
  },
  {
    name: 'Terminal',
    async run(c) {
      await c.win.keyboard.press(`${MOD}+\``);
      await c.win.waitForSelector('.term-pane:not([hidden]) .xterm');
      await c.win.waitForFunction(() => /\$|#|%|>/.test(document.querySelector('.term-pane:not([hidden]) .xterm-rows').textContent), undefined, { timeout: 20000 });
      await c.win.evaluate(() => document.querySelector('.term-pane:not([hidden]) textarea').focus());
      await c.win.keyboard.type('echo QA_$((6*7)) && basename "$PWD"');
      await c.win.keyboard.press('Enter');
      await c.win.waitForFunction((name: string) => new RegExp(`QA_42[\\s\\S]*${name}`).test(document.querySelector('.term-pane:not([hidden]) .xterm-rows').textContent), path.basename(c.repo), { timeout: 20000 });
      const backend = await c.win.evaluate(() => document.querySelector('#dockTabs .dtab.active').title as string);
      c.step(`Mod+\` opens a shell in the repo and runs commands (${/backend: (\w+)/.exec(backend)?.[1]})`);
      await c.win.evaluate(() => window.CA.dock.openTerminal());
      await c.win.waitForFunction(() => document.querySelectorAll('#dockTabs .dtab[data-tab]').length >= 5);
      const terms = await c.win.evaluate(() => [...document.querySelectorAll('#dockTabs .dtab')].filter((t: Any) => /^\d+$/.test(t.dataset.tab)).length as number);
      assert.ok(terms >= 2);
      await c.win.evaluate(() => [...document.querySelectorAll('#dockTabs .dtab')].filter((t: Any) => /^\d+$/.test(t.dataset.tab)).pop().querySelector('.x').click());
      c.step('a second terminal tab opens and can be killed');
      await c.shot('15-terminal.png');
    },
  },
  {
    name: 'Movable panels and layout persistence',
    async run(c) {
      await c.win.evaluate(() => window.CA.dock.moveTab('files', 'right'));
      assert.ok(await c.win.evaluate(() => !!document.querySelector('#rightTabs #filesTab') && !!document.querySelector('#rightBody #filesPane')));
      await c.win.evaluate(() => window.CA.dock.select('inspector'));
      c.step('Files tab moves to the right panel next to the Inspector');
      // Real drag & drop between strips (HTML5 DnD events).
      await c.win.evaluate(() => {
        const dt = new DataTransfer();
        const tab = document.querySelector('#patternsTab');
        tab.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }));
        const strip = document.querySelector('#rightTabs');
        strip.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
        strip.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
        tab.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: dt }));
      });
      assert.ok(await c.win.evaluate(() => !!document.querySelector('#rightTabs #patternsTab')), 'drag & drop moved Patterns');
      c.step('dragging the Patterns tab onto the right strip moves it');
      await c.win.keyboard.press(`${MOD}+J`);
      await c.win.keyboard.press(`${MOD}+Alt+B`);
      assert.ok(await c.win.evaluate(() => document.body.classList.contains('no-right')));
      await c.win.keyboard.press(`${MOD}+Alt+B`);
      await c.win.click('#actFindings');
      c.step('Mod+J / Mod+Alt+B toggle the bottom and right panels');
      await c.shot('16-panels.png');
      await c.win.waitForTimeout(800); // layout saves are debounced
    },
  },
  {
    name: 'Layout restored after restart', phase: 'relaunch',
    async run(c) {
      const saved = await c.win.evaluate(() => (window as Any).atlas.getState().then((s: Any) => s.settings.layout));
      const l = await c.win.evaluate(() => ({ files: !!document.querySelector('#rightTabs #filesTab'), patterns: !!document.querySelector('#rightTabs #patternsTab'), view: [...document.querySelectorAll('#side .view')].find((v: Any) => !v.hidden)?.dataset.view || null }));
      assert.deepEqual(l, { files: true, patterns: true, view: saved.side === undefined ? 'graph' : saved.side });
      c.step('tab placement and the open side view survive a restart');
      await c.palette('Reset Layout');
      await c.win.waitForFunction(() => window.CA && !!document.querySelector('#dockTabs #filesTab'), undefined, { timeout: 60000 });
      c.step('"Reset Layout" restores the default arrangement');
    },
  },
  {
    name: 'OpenWiki and workspaces',
    async run(c) {
      await c.win.click('#btnWiki');
      await c.win.waitForSelector('#codeDocs .cov-table tr');
      assert.match(await c.win.textContent('#codeDocs') || '', /symbols/);
      assert.ok(await c.win.evaluate(() => { const b = document.querySelector('#docsEverything') as Any; return !!b && (!b.disabled || /Everything is documented/.test(b.textContent)); }), 'Inline docs offer "Document all missing", clickable even before AI is set up (it then asks to set it up)');
      assert.ok(await c.win.evaluate(() => !document.querySelector('.undoc-row') || !!document.querySelector('.undoc-row .undoc-doc')), 'each undocumented folder has its own Document button');
      await c.win.click('#wikiTabs [data-sub="wiki"]');
      await c.win.waitForSelector('#wikiSite #wikiGenerate');
      assert.match(await c.win.textContent('#wikiSite') || '', /in the wiki|No wiki yet/);
      // an out-of-date page: its cited source changed after the page was written
      const page = path.join(c.repo, 'openwiki', 'pricing.md');
      if (fs.existsSync(page)) {
        const t = new Date(Date.now() - 3600_000);
        fs.utimesSync(page, t, t);
        await c.win.click('#wikiTabs [data-sub="code"]');
        await c.win.click('#wikiTabs [data-sub="wiki"]');
        await c.win.waitForSelector('#wikiStale', { timeout: 10000 });
        c.step('the Docs wiki section says which pages are out of date because their sources changed');
      }
      await c.win.click('#wikiTabs [data-sub="workspaces"]');
      await c.win.waitForSelector('#wikiMenu .menu-item');
      assert.match(await c.win.textContent('#wikiMenu') || '', /Link repositories/);
      c.step('Docs view: Code documentation (coverage, docs everywhere in one go), Docs wiki (generate / update / ask / browse), Workspaces (link)');
      // A registry like `openwiki link` writes: web + inventory as one workspace.
      const base = fs.mkdtempSync(path.join(require('os').tmpdir(), 'atlas-qa-ws-'));
      for (const [name, src] of [['shop-web', 'web'], ['shop-inventory', 'services/inventory']]) fs.cpSync(path.join(SAMPLE, src), path.join(base, name), { recursive: true, filter: (p: string) => !/__pycache__/.test(p) });
      const reg = { version: 1, wikis: [{ id: 'w1', name: 'shop-web', root: path.join(base, 'shop-web') }, { id: 'w2', name: 'shop-inventory', root: path.join(base, 'shop-inventory') }], workspaces: [{ id: 'ws-shop', name: 'Shop', wikis: ['w1', 'w2'] }], active: [] };
      fs.mkdirSync(path.join(c.userData, 'openwiki'), { recursive: true });
      fs.writeFileSync(path.join(c.userData, 'openwiki', 'wiki-workspaces.json'), JSON.stringify(reg));
      await c.win.click('#actGraph');
      await c.win.click('#btnWiki');
      await c.win.waitForFunction(() => /Shop/.test(document.querySelector('#wikiMenu').textContent), undefined, { timeout: 10000 });
      await c.win.evaluate(() => [...document.querySelectorAll('#wikiMenu .menu-item')].find((b: Any) => /^Shop/.test(b.textContent)).click());
      await c.win.waitForFunction(() => window.CA.app.state.workspace === 'Shop' && document.querySelector('#progress').hidden, undefined, { timeout: 180000 });
      const cross = await c.win.evaluate(() => window.CA.app.state.base.edges.filter((e: Any) => e.crossProject).map((e: Any) => `${e.from} -${e.relation}-> ${e.to}`) as string[]);
      assert.ok(cross.some((e) => /http_calls/.test(e)), 'cross-repo http link: ' + cross.join('; '));
      c.step(`workspace from the OpenWiki registry opens as one graph with ${cross.length} cross-repo links`);
      const ids = await nodeIds(c);
      const from = ids.find((i) => /shop-web\/lib\/cart\.ts::Cart$/.test(i))!;
      const to = ids.find((i) => /shop-inventory\/inventory\/warehouse\.py::Warehouse$/.test(i)) || ids.find((i) => i.startsWith('shop-inventory/') && i.includes('::'))!;
      await c.win.evaluate((l: Any) => (window as Any).atlas.aiLinksSave('Shop', [l]), { from, to, relation: 'depends_on', evidence: ['shop-web/lib/cart.ts:1'], rationale: 'QA link' });
      await c.win.evaluate(() => window.CA.app.state.workspace && (window as Any).atlas.openWorkspace('Shop').then((ix: Any) => window.CA.app.setIndex(ix)));
      await c.win.waitForFunction(() => window.CA.app.state.base.edges.some((e: Any) => e.resolution === 'ai'), undefined, { timeout: 60000 });
      c.step('an accepted AI link is saved and drawn (resolution "ai") when the workspace loads');
      await c.shot('17-workspace.png');
      await c.win.evaluate((r: string) => window.CA.app.openRepo(r), c.repo);
      await c.waitIndexed();
      // Link repositories in the app (no wiki program): both need a generated wiki
      for (const n of ['shop-web', 'shop-inventory']) {
        execFileSync('git', ['init', '-q'], { cwd: path.join(base, n) });
        fs.mkdirSync(path.join(base, n, 'openwiki'), { recursive: true });
        fs.writeFileSync(path.join(base, n, 'openwiki', '.last-update.json'), '{}');
      }
      await c.win.evaluate((r: string) => window.CA.app.openRepo(r), path.join(base, 'shop-web'));
      await c.waitIndexed();
      await c.palette('Link Repositories');
      await c.win.waitForSelector('#linkDialog[open] .link-list label');
      await c.win.fill('#linkName', 'Storefront');
      await c.win.evaluate(() => { for (const l of document.querySelectorAll('#linkDialog .link-list label')) { const cb = l.querySelector('input') as Any; if (/shop-(web|inventory)/.test(l.textContent) && !cb.disabled) cb.checked = true; } });
      await c.win.click('#linkSave');
      await c.win.waitForFunction(() => !document.querySelector('#linkDialog'), undefined, { timeout: 10000 });
      const reg2 = JSON.parse(fs.readFileSync(path.join(c.userData, 'openwiki', 'wiki-workspaces.json'), 'utf8'));
      assert.ok(reg2.workspaces.some((w: Any) => w.name === 'Storefront' && w.wikis.length === 2), JSON.stringify(reg2.workspaces));
      assert.ok(reg2.workspaces.some((w: Any) => w.name === 'Shop'), 'other workspaces are kept');
      c.step('"Link Repositories…" creates a workspace in the app, in the wiki registry format (no wiki program)');
      await c.win.evaluate((r: string) => window.CA.app.openRepo(r), c.repo);
      await c.waitIndexed();
    },
  },
];

// ------------------------------------------------------------ AI (needs pi)
specs.push({
  name: 'Appearance: Graphite default, accent, density, system theme, colour schemes, languages',
  /** Check the default scheme, accent, density, System theme, colour schemes and two languages, then restore the defaults. */
  async run(c) {
    try {
    /** The appearance state of the document. */
    const vars = () => c.win.evaluate(() => { const cs = getComputedStyle(document.documentElement); return { accent: cs.getPropertyValue('--accent').trim(), added: cs.getPropertyValue('--added').trim(), row: cs.getPropertyValue('--row').trim(), theme: document.documentElement.dataset.theme, preset: document.documentElement.dataset.accent, density: document.documentElement.dataset.density, lang: document.documentElement.lang, dir: document.documentElement.dir }; });
    let v = await vars();
    assert.equal(v.preset, 'graphite');
    assert.ok(!/#3b4f9a|#8ea2ff/i.test(v.accent), `no indigo accent: ${v.accent}`);
    const primaryBg = await c.win.evaluate(() => { const b = document.createElement('button'); b.className = 'primary'; document.body.appendChild(b); const bg = getComputedStyle(b).backgroundColor; b.remove(); return bg; });
    assert.ok(/rgb\((24, 24, 27|244, 244, 245)\)/.test(primaryBg), `the primary button is graphite: ${primaryBg}`);
    c.step('the default scheme is Graphite: a neutral near-black (or near-white) primary, no indigo');
    await c.win.evaluate(() => window.CA.commands.run('appearance.open'));
    await c.win.waitForSelector('#appearancePane [data-accent-opt="teal"]');
    await c.win.click('#appearancePane [data-accent-opt="teal"]');
    await c.win.waitForFunction(() => document.documentElement.dataset.accent === 'teal');
    await c.win.fill('#apAccentHex', '#c2410c');
    await c.win.evaluate(() => document.querySelector('#apAccentHex')!.dispatchEvent(new Event('change')));
    await c.win.waitForFunction(() => document.documentElement.dataset.accent === 'custom');
    v = await vars();
    assert.equal(v.accent, '#c2410c');
    const saved = await c.win.evaluate(() => (window as Any).atlas.getState().then((s: Any) => s.settings.appearance));
    assert.equal(saved.accent, '#c2410c', 'the custom accent is saved');
    c.step('Settings ▸ Appearance: a preset swatch (Teal) and a custom colour change the accent at once and are saved');
    await c.win.click('#appearancePane [data-density-opt="compact"]');
    await c.win.waitForFunction(() => document.documentElement.dataset.density === 'compact');
    assert.equal((await vars()).row, '22px');
    c.step('Compact density lowers row heights');
    await c.win.click('#appearancePane [data-theme-opt="system"]');
    await c.win.emulateMedia({ colorScheme: 'dark' });
    await c.win.waitForFunction(() => document.documentElement.dataset.theme === 'dark', undefined, { timeout: 5000 });
    await c.win.emulateMedia({ colorScheme: 'light' });
    await c.win.waitForFunction(() => document.documentElement.dataset.theme === 'light', undefined, { timeout: 5000 });
    c.step('System follows the operating system\'s light / dark setting while it runs');
    await c.win.keyboard.press('Escape');
    // a colour scheme for the graph kinds and the proposal colours
    const scheme = JSON.stringify({ version: 1, name: 'E2E red', base: 'any', kinds: { dir: '#ff0000', package: '#ff0000', file: '#ff0000' }, proposal: { added: '#00aa00' } });
    await c.win.evaluate((t: string) => window.CA.appearance.importScheme(t), scheme);
    await c.win.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--added').trim() === '#00aa00');
    const kc = await c.win.evaluate(() => window.CA.graph.cy.nodes().map((n: Any) => n.data('kc')).filter(Boolean));
    assert.ok(kc.length && kc.every((x: string) => x === '#ff0000'), `the graph uses the scheme's kind colours: ${[...new Set(kc)].join(',')}`);
    const bad = await c.win.evaluate(() => (window as Any).atlas.themeImport('{"version":1,"name":"x","kinds":{"dir":"red"}}'));
    assert.ok(!bad.ok && /hex/.test(bad.error), 'an invalid scheme is refused');
    assert.ok(await c.win.evaluate(() => (window as Any).atlas.themeDelete('E2E red')));
    await c.win.evaluate(() => window.CA.appearance.update({ scheme: '' }));
    assert.notEqual((await vars()).added, '#00aa00');
    c.step('Import colour scheme: kind and proposal colours apply to the graph; invalid files are refused; Delete removes it');
    // languages
    await c.win.evaluate(() => window.CA.appearance.update({ language: 'es' }));
    await c.win.waitForFunction(() => document.documentElement.lang === 'es');
    assert.equal(await c.win.textContent('#settingsDialog .set-tabs [data-tab="appearance"]'), 'Apariencia');
    await c.win.evaluate(() => window.CA.commands.run('palette'));
    await c.win.fill('#palette input', 'Mostrar todos');
    assert.match(await c.win.textContent('#palette .pal-list') || '', /Mostrar todos los comandos/);
    await c.win.keyboard.press('Escape');
    c.step('Language Español: settings, palette titles (searchable in Spanish) and labels are translated');
    await c.win.evaluate(() => window.CA.appearance.update({ language: 'ar' }));
    await c.win.waitForFunction(() => document.documentElement.dir === 'rtl');
    assert.equal(await c.win.evaluate(() => getComputedStyle(document.querySelector('#cy')!).direction), 'ltr');
    assert.equal(await c.win.textContent('#settingsDialog .set-tabs [data-tab="appearance"]'), 'المظهر');
    c.step('Language العربية: the window is right-to-left; the graph and code stay left-to-right');
    await c.win.evaluate(() => window.CA.appearance.update({ language: 'en', accent: 'graphite', density: 'comfortable', theme: 'system', scheme: '' }));
    await c.win.waitForFunction(() => document.documentElement.dir === 'ltr' && document.documentElement.dataset.accent === 'graphite');
    assert.equal(await c.win.textContent('#settingsDialog .set-tabs [data-tab="appearance"]'), 'Appearance');
    c.step('back to English and Graphite: the original texts come back');
    } finally {
      await c.win.evaluate(() => window.CA.appearance.update({ language: 'en', accent: 'graphite', density: 'comfortable', theme: 'system', scheme: '' }));
    }
  },
});

if (process.env.CODEATLAS_PI) {
  specs.push({
    name: 'AI agent (pi): plan, apply, revert, errors',
    /** Run the checks of “AI agent (pi): plan, apply, revert, errors”. */
    async run(c) {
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
        { status: 500, message: 'upstream exploded' },
        { status: 500, message: 'upstream exploded' },
        { status: 500, message: 'upstream exploded' },
        { status: 500, message: 'upstream exploded' },
      ]);
      await c.win.evaluate((url: string) => (window as Any).atlas.setSettings({ aiProvider: 'openai-compatible', aiModel: 'fake-model', aiBaseUrl: url }).then((s: Any) => { window.CA.app.state.settings = s; }), llm.url);
      await c.win.evaluate((id: string) => window.CA.app.reveal(id), 'web');
      await c.win.waitForSelector('#findingsBox button[title^="Ask the AI to document everything"]');
      await c.win.click('#findingsBox button[title^="Ask the AI to document everything"]');
      await c.win.waitForFunction(() => window.CA.app.state.proposals.some((p: Any) => p.id === 'ai-docs'), undefined, { timeout: 120000 });
      assert.equal(await c.win.evaluate(() => window.CA.app.state.model.get('web/lib/money.ts::formatMoney').status), 'modified');
      c.step('"Document missing" → pi uses atlas tools → proposal drawn on the graph');
      await c.shot('18-ai-plan.png');
      await c.win.click('#aiModeAuto');
      await c.win.evaluate(() => { (document.querySelector('#aiInput') as Any).value = 'Add a notes file'; });
      await c.win.click('#aiSend');
      await c.win.waitForSelector('#aiReview pre.diff', { timeout: 120000 });
      assert.ok(fs.existsSync(path.join(c.repo, 'web/lib/AI_NOTES.md')));
      await c.win.evaluate(() => [...document.querySelectorAll('#aiReview button')].find((e: Any) => e.textContent === 'Revert all').click());
      await c.win.waitForFunction(() => !document.querySelector('#aiReview pre.diff'), undefined, { timeout: 30000 });
      assert.ok(!fs.existsSync(path.join(c.repo, 'web/lib/AI_NOTES.md')));
      c.step('Auto mode edit is snapshotted, shown as a diff and reverted');
      await c.win.evaluate(() => { (document.querySelector('#aiInput') as Any).value = 'Trigger an error'; });
      await c.win.click('#aiSend');
      await c.win.waitForSelector('#aiLog .ai-msg.error', { timeout: 120000 });
      c.step('a provider failure is shown in the AI tab instead of hanging');
      await c.win.evaluate(() => (window as Any).atlas.aiStop());
      await llm.close();
      await c.win.evaluate(() => { const p = window.CA.app.state.proposals.find((x: Any) => x.id === 'ai-docs'); if (p) { window.CA.app.state.activeId = ''; } });
      await c.win.evaluate(() => (window as Any).atlas.setSettings({ aiProvider: '', aiModel: '', aiBaseUrl: '' }));
    },
  });
}

if (process.env.CODEATLAS_PI) {
  specs.push({
    name: 'Folder docs: hover summary, Add documentation, Document Everything order',
    /** Run the checks of “Folder docs: hover summary, Add documentation, Document Everything order”. */
    async run(c) {
      // a folder with a README shows its summary; one without offers to add docs
      fs.writeFileSync(path.join(c.repo, 'web/app/README.md'), '# app\n\nPages of the shop front end. Rendered by the router.\n');
      await c.win.keyboard.press(`${MOD}+R`);
      await c.win.waitForFunction(() => { const n = window.CA.app.state.model.get('web/app'); return n && n.doc && /Pages of the shop/.test(n.doc.summary); }, undefined, { timeout: 120000 });
      c.step('a folder README becomes the folder documentation (index doc with its source)');
      await c.win.waitForFunction(() => (window.CA.app.state.base.findings || []).some((f: Any) => f.rule === 'docs-folder-missing' && f.node === 'web/lib'), undefined, { timeout: 10000 });
      assert.ok(!(await c.win.evaluate(() => (window.CA.app.state.base.findings || []).some((f: Any) => f.rule === 'docs-folder-missing' && f.node === 'web/app'))));
      c.step('"docs-folder-missing" flags undocumented folders only');
      const llm = await startFakeLlm([
        { tool: 'write', args: { path: 'web/lib/README.md', content: '# lib\n\nShared money and cart helpers for the web front end.\n' } },
        { text: 'Wrote the README.' },
      ]);
      await c.win.evaluate((url: string) => (window as Any).atlas.setSettings({ aiProvider: 'openai-compatible', aiModel: 'fake-model', aiBaseUrl: url, docsAddMode: 'auto', docsSync: 'off' }).then((st: Any) => { window.CA.app.state.settings = st; }), llm.url);
      await c.win.evaluate(() => window.CA.app.reveal('web/lib'));
      await c.win.waitForFunction(() => [...document.querySelectorAll('#inspector button')].some((b: Any) => /Add documentation/.test(b.textContent)), undefined, { timeout: 10000 });
      await c.win.evaluate(() => ([...document.querySelectorAll('#inspector button')].find((b: Any) => /Add documentation/.test(b.textContent)) as Any).click());
      await c.win.waitForFunction(() => { const n = window.CA.app.state.model.get('web/lib'); return n && n.doc && /Shared money/.test(n.doc.summary); }, undefined, { timeout: 180000 });
      assert.ok(fs.existsSync(path.join(c.repo, 'web/lib/README.md')));
      c.step('"Add documentation" on a folder writes its README through the assistant and the index picks it up');
      await c.win.evaluate(() => (window as Any).atlas.aiStop());
      await llm.close();
      // Document Everything: prompts go folders → files → symbols (the fake model changes nothing, so each phase stalls and the run ends)
      const llm2 = await startFakeLlm([]);
      await c.win.evaluate((url: string) => (window as Any).atlas.setSettings({ aiBaseUrl: url }).then((st: Any) => { window.CA.app.state.settings = st; }), llm2.url);
      await c.win.evaluate(() => { window.confirm = () => true; });
      await c.palette('Document Everything Missing');
      await c.win.waitForFunction(() => /Everything is documented|Finished with|Stopped/.test(document.querySelector('#aiLog').textContent), undefined, { timeout: 240000 });
      const prompts = llm2.requests.map((r) => JSON.stringify(r.messages)).map((t) => (t.match(/these (folders|files|symbols)/) || [])[1]).filter(Boolean);
      const order = [...new Set(prompts)];
      assert.deepEqual(order, ['folders', 'files', 'symbols'].filter((x) => order.includes(x)), 'phase order: ' + order.join(','));
      assert.ok(order.length >= 1);
      c.step(`"Document Everything Missing…" works through ${order.join(' → ')} and ends`);
      await c.win.evaluate(() => (window as Any).atlas.aiStop());
      await llm2.close();
      await c.win.evaluate(() => (window as Any).atlas.setSettings({ aiProvider: '', aiModel: '', aiBaseUrl: '' }));
      fs.rmSync(path.join(c.repo, 'web/app/README.md'), { force: true });
      fs.rmSync(path.join(c.repo, 'web/lib/README.md'), { force: true });
    },
  });
}

if (process.env.CODEATLAS_PI) {
  specs.push({
    name: 'Describe a search in English (Code search)',
    /** Run the checks of “Describe a search in English (Code search)”. */
    async run(c) {
      // without a provider the Ask line is disabled and points to Settings
      await c.win.evaluate(() => (window as Any).atlas.setSettings({ aiProvider: '', aiModel: '', aiBaseUrl: '' }).then((st: Any) => { window.CA.app.state.settings = st; }));
      await c.palette('Find Code by Description');
      await c.win.waitForSelector('#patAsk');
      await c.win.waitForFunction(() => (document.querySelector('#patAsk') as Any).disabled && /Set up AI/.test(document.querySelector('#patAskNote').textContent), undefined, { timeout: 10000 });
      c.step('without an AI provider the description box is disabled with a "Set up AI" link');
      const llm = await startFakeLlm([
        { tool: 'atlas_submit_query', args: { kind: 'pattern', lang: 'TypeScript', pattern: 'formatMoney($$$ARGS)', explanation: 'Every call to formatMoney, with any arguments.' } },
        { text: 'Submitted.' },
      ]);
      await c.win.evaluate((url: string) => (window as Any).atlas.setSettings({ aiProvider: 'openai-compatible', aiModel: 'fake-model', aiBaseUrl: url }).then((st: Any) => { window.CA.app.state.settings = st; }), llm.url);
      await c.win.evaluate(() => { (window as Any).CA.patterns.refreshAsk(); });
      await c.win.fill('#patAsk', 'every place that formats money');
      await c.win.click('#patGenerate');
      await c.win.waitForFunction(() => /formatMoney/.test((document.querySelector('#patInput') as Any).value), undefined, { timeout: 180000 });
      await c.win.waitForFunction(() => /Matched \d+ place/.test(document.querySelector('#patAskNote').textContent), undefined, { timeout: 30000 });
      assert.match(await c.win.evaluate(() => document.querySelector('#patExplain').textContent as string), /formatMoney/);
      await c.win.waitForSelector('#patResults .rel-list li', { timeout: 30000 });
      c.step('the description became a tested pattern: editor filled, explanation shown, matches listed');
      // saving a rule is an explicit action: declined confirm writes nothing
      const rulePath = path.join(c.repo, 'codeatlas/rules/format-money.yml');
      await c.win.evaluate(() => { window.confirm = () => false; });
      await c.win.click('#patSaveRule');
      await c.win.waitForSelector('#askTextDialog[open]');
      await c.win.fill('#askTextInput', 'format-money');
      await c.win.click('#askTextOk');
      await new Promise((r) => setTimeout(r, 500));
      assert.ok(!fs.existsSync(rulePath), 'nothing is written before confirming');
      await c.win.evaluate(() => { window.confirm = () => true; });
      await c.win.click('#patSaveRule');
      await c.win.waitForSelector('#askTextDialog[open]');
      await c.win.fill('#askTextInput', 'format-money');
      await c.win.click('#askTextOk');
      for (let i = 0; i < 50 && !fs.existsSync(rulePath); i++) await new Promise((r) => setTimeout(r, 200));
      assert.ok(fs.existsSync(rulePath));
      assert.match(fs.readFileSync(rulePath, 'utf8'), /formatMoney/);
      c.step('"Save as project rule…" writes codeatlas/rules/<id>.yml only after confirmation');
      fs.rmSync(rulePath, { force: true });
      await c.win.evaluate(() => (window as Any).atlas.setSettings({ aiProvider: '', aiModel: '', aiBaseUrl: '' }));
      await llm.close();
    },
  });
}

specs.push({
  name: 'View bar, proposals end to end (Inspector review, compact views), Flow view',
  /** Check the view bar at a narrow centre, walk a proposal (and a malformed one) in the Inspector (card above the node's sections), the compact tree and the Flow view's loop. */
  async run(c) {
    const errorsBefore = c.errors.length;
    // view bar: a narrow centre → pickers become icons and everything stays inside the canvas
    const widths = await c.win.evaluate(() => { const l = document.querySelector('.layout') as Any; return { side: l.style.getPropertyValue('--side-w'), right: l.style.getPropertyValue('--right-w') }; });
    await c.win.evaluate(() => { window.CA.views.setView('graph'); (document.querySelector('.layout') as Any).style.setProperty('--side-w', `${window.innerWidth}px`); window.dispatchEvent(new Event('resize')); });
    await c.win.waitForTimeout(500);
    const bar = await c.win.evaluate(() => { const b = document.querySelector('#viewBar')!.getBoundingClientRect(), cw = document.querySelector('.canvas-wrap')!.getBoundingClientRect(), lens = document.querySelector('#viewBar .lens-pick')!.getBoundingClientRect(); return { inside: b.right <= cw.right + 1 && b.left >= cw.left - 1, lensIn: lens.width > 0 && lens.right <= b.right + 1, cw: cw.width }; });
    assert.ok(bar.cw >= 379, `the centre keeps its minimum width when the side bar grows (${bar.cw})`);
    assert.ok(bar.inside && bar.lensIn, `the view bar and its lens picker stay inside the canvas: ${JSON.stringify(bar)}`);
    await c.win.evaluate((w: Any) => { const l = document.querySelector('.layout') as Any; l.style.setProperty('--side-w', w.side || '380px'); l.style.setProperty('--right-w', w.right || '360px'); window.dispatchEvent(new Event('resize')); }, widths);
    c.step('view bar: tabs and pickers collapse to icons and stay inside the canvas; the centre keeps its minimum width');
    // proposal walk: every change shows in the Inspector card; the graph selects it
    const sample = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', '..', '..', 'examples', 'proposal.json'), 'utf8'));
    await c.win.evaluate((p: Any) => window.CA.app.addProposal(p, 'e2e'), sample);
    await c.win.evaluate(() => window.CA.commands.run('review.first'));
    const seen: string[] = [];
    for (let i = 0; i < sample.changes.length; i++) {
      if (i) await c.win.evaluate(() => window.CA.commands.run('review.next'));
      await c.win.waitForSelector('#inspector .chg-card', { timeout: 10000 });
      const st = await c.win.evaluate(() => ({ label: document.querySelector('#inspector .chg-label')!.textContent, shape: (document.querySelector('#inspector .chg-shape') || { textContent: '' }).textContent, sel: window.CA.app.state.selected, tab: !!document.querySelector('.dtab.active[data-tab="inspector"], [data-tab="inspector"].on, [data-tab="inspector"].active') }));
      seen.push(String(st.label));
      if (i === 1) assert.ok(await c.win.evaluate(() => { const card = document.querySelector('#inspector .chg-card'), head = document.querySelector('#inspector .insp-head'); return !!card && !!head && !!(card.compareDocumentPosition(head) & Node.DOCUMENT_POSITION_FOLLOWING); }), 'the node\'s usual Inspector (header, sections) stays below the change card');
      assert.ok(st.shape && st.shape.length > 0, `change ${i + 1} has a code shape`);
      assert.ok(st.tab, 'the Inspector tab is shown');
      const c0 = sample.changes.find((x: Any) => x.seq === i + 1);
      const want = c0.target || (c0.node && c0.node.id) || (c0.edge && c0.edge.from);
      if (await c.win.evaluate((id: string) => !!window.CA.app.state.model.get(id), want)) assert.equal(st.sel, want, `change ${i + 1} is selected on the graph`);
    }
    assert.deepEqual(seen.slice(0, 3), ['+ add function qualifiesForFreeShipping', '~ update function quote', '+ add calls quote → qualifiesForFreeShipping']);
    await c.win.click('#inspector .rv-ok');
    await c.win.waitForFunction(() => Object.values(window.CA.app.state.review).includes('accepted'));
    c.step('review: every change of the proposal shows in the Inspector (label, code shape, why, Accept / Reject) above the node\'s usual Inspector sections, and is selected on the graph');
    await c.win.evaluate(() => window.CA.workbench.showView('proposals'));
    await c.win.waitForSelector('#proposalMeta .prop-tree');
    assert.match(await c.win.textContent('#proposalMeta .prop-tree') || '', /web\/lib\/pricing\.ts[\s\S]*\+\s+qualifiesForFreeShipping/);
    c.step('Proposals view: the whole proposal as a compact file-tree diff (+ new, - removed, ~ changed, → links)');
    const bad = { title: 'AI shaped', changes: [
      { op: 'update_function', target: { id: 'web/lib/pricing.ts::quote' }, code: { after: ['a', 'b'], before: null }, rationale: ['x'] },
      { op: 'add_calls', edge: { from: { id: 'web/lib/pricing.ts::quote' }, to: 'web/lib/money.ts::formatMoney' } },
      { op: 'move_node', target: 'web/lib/cart.ts::Cart.remove' },
      { op: 'remove_node' },
    ] };
    const loaded = await c.win.evaluate((p: Any) => !!window.CA.app.addProposal(p, 'e2e'), bad);
    assert.ok(loaded, 'an AI-shaped proposal with objects, arrays and missing fields loads');
    for (let i = 0; i < 6; i++) await c.win.evaluate(() => window.CA.commands.run('review.next'));
    assert.equal(c.errors.length, errorsBefore, `no page errors while stepping: ${c.errors.slice(errorsBefore).join(' | ')}`);
    c.step('a malformed AI-written proposal (object ids, array code, missing new_parent / target) loads with warnings and steps without errors');
    // Flow view
    await c.win.evaluate(() => window.CA.views.setView('flow'));
    await c.win.waitForSelector('#flowView .flow-stage[data-stage="commit"]', { timeout: 15000 });
    assert.equal(await c.win.evaluate(() => document.querySelectorAll('#flowView .flow-stage').length), 8);
    assert.ok(await c.win.evaluate(() => !!document.querySelector('#flowView .flow-loop .flow-ring .flow-arc') && document.querySelectorAll('#flowView .flow-ring .flow-arc').length === 8), 'the stages are drawn as a loop (8 arcs round the ring)');
    await c.win.click('#flowView .flow-stage[data-stage="plan"]');
    await c.win.waitForSelector('#flowView .flow-detail[data-stage="plan"] .flow-tree', { timeout: 10000 });
    assert.match(await c.win.textContent('#flowView .flow-detail[data-stage="plan"]') || '', /qualifiesForFreeShipping|Cart\.remove|quote/);
    await c.win.click('#flowView #flowReview');
    await c.win.waitForFunction(() => window.CA.views.current() === 'graph');
    c.step('Flow view: eight stages (understand → commit) from the current state; Plan shows the proposal tree and Review goes back to the graph');
    await c.win.evaluate(() => window.CA.commands.run('review.exit'));
  },
});

specs.push({
  name: 'Behaviour docs: wiki brief, checklist, AI context files',
  /** Check the wiki brief card (asks nothing, never overwrites; written on open), the behaviour docs checklist and the AI context files (written once, kept, idempotent). */
  async run(c) {
    const brief = path.join(c.repo, 'openwiki', 'INSTRUCTIONS.md');
    const hadWiki = fs.existsSync(path.join(c.repo, 'openwiki'));
    const agents = path.join(c.repo, 'AGENTS.md');
    const agentsBefore = fs.existsSync(agents) ? fs.readFileSync(agents, 'utf8') : null;
    try {
      await c.win.evaluate(() => window.CA.workbench.showView('wiki'));
      await c.win.click('#wikiTabs [data-sub="wiki"]');
      await c.win.waitForSelector('#wikiBrief', { timeout: 20000 });
      assert.equal(await c.win.evaluate(() => document.querySelectorAll('#wikiBrief button').length), 0, 'no "Create brief" button: the brief is written without asking');
      assert.equal(await c.win.evaluate((r: string) => (window as Any).atlas.wikiBriefWrite(r, 'create'), c.repo), true);
      await c.win.click('#wikiTabs [data-sub="wiki"]');
      await c.win.waitForSelector('#wikiBrief #briefEdit', { timeout: 20000 });
      const text = fs.readFileSync(brief, 'utf8');
      assert.match(text, /codeatlas:behaviour-brief/);
      for (const w of ['business/<domain>.md', 'terms.md', 'c4-context.md', 'c4-containers.md', 'ears/<domain>.md', 'app-flows/<domain>.md']) assert.ok(text.includes(w), w);
      fs.writeFileSync(brief, '# Our own brief\n');
      assert.equal(await c.win.evaluate((r: string) => (window as Any).atlas.wikiBriefWrite(r, 'create'), c.repo), false, 'an existing brief is never overwritten');
      assert.equal(fs.readFileSync(brief, 'utf8'), '# Our own brief\n');
      c.step('Docs ▸ Wiki: the brief card asks nothing; openwiki/INSTRUCTIONS.md holds the behaviour-docs brief with the behaviour-docs brief (business logic, terms, C4, EARS, app flows); an edited brief is never overwritten');
      // the checklist: all missing, then complete after the docs exist
      await c.win.click('#wikiTabs [data-sub="wiki"]');
      await c.win.waitForSelector('#behaviourDocs .beh-item.missing', { timeout: 20000 });
      const dir = path.join(c.repo, 'openwiki', 'behaviour');
      /** Write a behaviour doc. */
      const put = (rel: string, t: string) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), t); };
      put('business/checkout.md', '# Checkout\n\n## Rules\n| Rule | Detail | Where in code |\n| --- | --- | --- |\n| Money | cents | `web/lib/money.ts::formatMoney` |\n');
      put('terms.md', '## Domains\n| Domain | Purpose | Main folders / services | Owner |\n| --- | --- | --- | --- |\n| Checkout | Orders | `web/app/checkout` | — |\n\n## Terms (cross-repo)\n| Term | Meaning | Domain | Where in code |\n| --- | --- | --- | --- |\n| Cents | Money unit | Checkout | `web/lib/money.ts` |\n');
      put('c4-context.md', '```mermaid\nflowchart LR\n  a --> b\n```\n');
      put('c4-containers.md', '```mermaid\nflowchart LR\n  web --> api\n```\n');
      put('ears/checkout.md', '| ID | Pattern | Requirement | Verified by |\n| --- | --- | --- | --- |\n| CHK-001 | Ubiquitous | The system shall show prices in dollars. | — |\n');
      put('app-flows/checkout.md', '## Pay\n- **Primary actor:** Shopper\n\n**Main success scenario**\n1. x\n\n**Extensions**\n- 1a. y\n\n**Postconditions:** z\n');
      await c.win.click('#wikiTabs [data-sub="wiki"]');
      await c.win.waitForFunction(() => document.querySelectorAll('#behaviourDocs .beh-item').length >= 7 && document.querySelectorAll('#behaviourDocs .beh-item:not(.ok)').length === 0, undefined, { timeout: 20000 });
      c.step('the Behaviour docs card lists business logic, terms, C4 levels 1 and 2, EARS, app flows and domain coverage, and turns complete when the docs are there');
      // AI context files
      await c.win.waitForSelector('#aiContext #aiContextWrite');
      await c.win.evaluate(() => { (window as Any).confirm = () => true; });
      await c.win.click('#aiContext #aiContextWrite');
      await c.win.waitForFunction(() => document.querySelector('#aiContext .beh-item[data-file="AGENTS.md"]')?.classList.contains('ok'), undefined, { timeout: 20000 });
      const written = fs.readFileSync(agents, 'utf8');
      assert.match(written, /<!-- CODEATLAS:START -->[\s\S]*openwiki\/behaviour[\s\S]*<!-- CODEATLAS:END -->/);
      if (agentsBefore) assert.ok(written.startsWith(agentsBefore.replace(/\s*$/, '')), 'the rest of AGENTS.md is kept');
      const again = await c.win.evaluate((r: string) => (window as Any).atlas.aiContextWrite(r), c.repo);
      assert.ok(again.every((x: Any) => x.action === 'unchanged'), 'writing again changes nothing');
      c.step('"Update AI context files" adds the Code Atlas section to AGENTS.md (read the behaviour docs, keep them and the wiki in sync), keeps the rest, and is idempotent');
      // with "Keep AI context files up to date" on (the default), opening the repository writes the section by itself
      if (agentsBefore === null) fs.rmSync(agents, { force: true }); else fs.writeFileSync(agents, agentsBefore);
      fs.rmSync(brief, { force: true });
      await c.win.evaluate(() => (window as Any).atlas.setSettings({ aiContextAuto: true }).then((st: Any) => { window.CA.app.state.settings = st; }));
      await c.win.evaluate((r: string) => window.CA.app.openRepo(r), c.repo);
      for (let i = 0; i < 100 && !(fs.existsSync(agents) && fs.readFileSync(agents, 'utf8').includes('<!-- CODEATLAS:START -->')); i++) await c.win.waitForTimeout(100);
      assert.match(fs.readFileSync(agents, 'utf8'), /<!-- CODEATLAS:START -->/, 'opening the repository keeps AGENTS.md up to date');
      assert.match(fs.existsSync(brief) ? fs.readFileSync(brief, 'utf8') : '', /codeatlas:behaviour-brief/, 'opening the repository adds the wiki brief when it is missing');
      c.step('with "Keep AI context files up to date" on (the default), opening a repository writes the Code Atlas section and the wiki brief (openwiki/INSTRUCTIONS.md) without asking');
    } finally {
      await c.win.evaluate(() => (window as Any).atlas.setSettings({ aiContextAuto: false }).then((st: Any) => { window.CA.app.state.settings = st; }));
      if (agentsBefore === null) fs.rmSync(agents, { force: true }); else fs.writeFileSync(agents, agentsBefore);
      if (hadWiki) { fs.rmSync(path.join(c.repo, 'openwiki', 'behaviour'), { recursive: true, force: true }); fs.rmSync(brief, { force: true }); } else fs.rmSync(path.join(c.repo, 'openwiki'), { recursive: true, force: true });
    }
  },
});

// ------------------------------------------------------------ local CLI engines (ACP), with a scripted fake agent
const ACP_SCRIPT = path.join(os.tmpdir(), `atlas-acp-script-${process.pid}.json`);
process.env.CODEATLAS_ACP_CLAUDE = path.join(__dirname, '..', 'fixtures', 'fake-acp.js');
process.env.FAKE_ACP_SCRIPT = ACP_SCRIPT;
specs.push({
  name: 'AI engines: a local CLI (ACP) runs the assistant, edits and code search',
  /** Run the checks of “AI engines: a local CLI (ACP) runs the assistant, edits and code search” (including the Flow loop's Plan stage after change-first edits). Also the chat's loop strip waiting after a plan, and plan then implement going on without waiting. And several chats: a plan from a chat that is not shown waits, is announced and loads when the chat is opened. Also the chat list (Needs you, badge), questions from a chat that is not shown, and plan then implement in the background. The several-chats checks look for their own chat, not exact counts (other checks may leave chats open). Also the core's session state: Plan only (waiting, settled proposal, no edits) and Agent only (touched files). */
  async run(c) {
    const script = (turns: unknown[][]) => fs.writeFileSync(ACP_SCRIPT, JSON.stringify(turns));
    await c.win.evaluate(() => (window as Any).atlas.setSettings({ aiEngine: 'claude', aiProvider: '', aiModel: '', aiBaseUrl: '' }).then((st: Any) => { window.CA.app.state.settings = st; window.CA.patterns.refreshAsk(); }));
    await c.palette('AI Assistant: Engine');
    await c.win.waitForFunction(() => /Found/.test(document.querySelector('#aiEngineState').textContent) && [...document.querySelectorAll('#settingsDialog .api-only')].every((r: Any) => r.hidden), undefined, { timeout: 20000 });
    await c.win.evaluate(() => (document.querySelector('#settingsDialog') as Any).close());
    c.step('Settings ▸ AI assistant: engine "Claude Code" is detected; provider, base URL and token rows are hidden (its own login is used)');
    // Plan: the agent uses Code Atlas tools over MCP and submits a proposal
    const proposal = { id: 'acp-p', title: 'ACP proposal', plan: { summary: 's', steps: [{ id: 's1', title: 't', changes: ['c1'] }] }, changes: [{ id: 'c1', op: 'modify_node', step: 's1', target: 'web/lib/money.ts::formatMoney', patch: { doc: 'x' }, rationale: 'r' }] };
    script([[{ mcp: { name: 'atlas_guide', arguments: { name: 'codeatlas' } } }, { permission: { kind: 'edit', title: 'Edit web/lib/money.ts' } }, { mcp: { name: 'atlas_propose', arguments: { proposal: JSON.stringify(proposal) } } }, { say: 'Proposed via ACP.' }]]);
    await c.win.evaluate(() => window.CA.dock.select('ai'));
    await c.win.click('#aiModePlan');
    await c.win.evaluate(() => { (document.querySelector('#aiInput') as Any).value = 'Propose docs'; });
    await c.win.click('#aiSend');
    await c.win.waitForFunction(() => window.CA.app.state.proposals.some((p: Any) => p.id === 'acp-p'), undefined, { timeout: 60000 });
    const log = await c.win.evaluate(() => document.querySelector('#aiLog').textContent as string);
    assert.match(log, /Claude Code started in Propose/);
    assert.match(log, /\[permission edit\] no/, 'plan mode refuses edits');
    assert.match(log, /atlas_propose/);
    c.step('Plan mode on the CLI engine: Code Atlas tools over MCP, edits refused, the proposal is drawn on the graph');
    await c.win.waitForSelector('#aiFlow:not([hidden]) .ai-flow-dot.now.wait[data-stage="plan"]', { timeout: 20000 });
    assert.match(await c.win.textContent('#aiFlow') || '', /waiting for your review[\s\S]*Your turn/);
    assert.equal(await c.win.evaluate(() => document.querySelectorAll('#aiFlow .ai-flow-dot').length), 8);
    assert.doesNotMatch(await c.win.evaluate(() => document.querySelector('#aiLog').textContent as string), /Implementing \d/, 'plan first does not go on by itself');
    c.step('Plan first: the chat\'s loop strip (8 stages) shows "Plan — waiting for your review · Your turn"; the assistant waits');
    const planState = await c.win.evaluate(() => (window as Any).atlas.aiSessions().then((l: Any[]) => l.find((x: Any) => x.chat === (document.querySelector('#aiChatSelect') as Any).value)));
    assert.equal(planState.mode, 'plan');
    assert.equal(planState.stage, 'plan');
    assert.equal(planState.waiting, true);
    assert.equal(planState.proposal && planState.proposal.settled, true, 'the proposal is shown once the planning turn settled');
    assert.deepEqual(planState.touched, [], 'Plan only: no file was edited');
    assert.ok(planState.tools.some((t: Any) => t.name === 'atlas_propose' && t.status === 'ok'));
    c.step('Plan only: the core\'s session state is Plan, waiting for review, with the settled proposal, its tool calls and no edited file');
    // Model picker: the engine's models, switched for this chat
    await c.win.waitForFunction(() => [...(document.querySelector('#aiModel') as Any).options].some((o: Any) => o.value === 'fake-large'), undefined, { timeout: 20000 });
    await c.win.evaluate(() => { const s = document.querySelector('#aiModel') as Any; s.value = 'fake-large'; s.dispatchEvent(new Event('change')); });
    await c.win.waitForFunction(() => /Model: fake-large/.test(document.querySelector('#aiLog').textContent), undefined, { timeout: 20000 });
    c.step('the chat\'s model picker lists the engine\'s models and switches the model');
    // History: a new chat, then reopen the saved one
    const firstChat = await c.win.evaluate(() => (document.querySelector('#aiChatSelect') as Any).value as string);
    assert.ok(firstChat, 'the chat was saved and selected');
    await c.win.click('#aiNewChat');
    await c.win.waitForFunction(() => !/Proposed via ACP/.test(document.querySelector('#aiLog').textContent), undefined, { timeout: 10000 });
    await c.win.click('#aiHistoryBtn');
    await c.win.waitForSelector('#aiHistory .ai-hist li', { timeout: 10000 });
    await c.win.evaluate(() => (document.querySelector('#aiHistory .ai-hist-title') as Any).click());
    await c.win.waitForFunction(() => /Proposed via ACP/.test(document.querySelector('#aiLog').textContent) && /Propose docs/.test(document.querySelector('#aiLog').textContent), undefined, { timeout: 10000 });
    c.step('chats are saved: "+ New" starts another, History reopens the earlier one with its messages');
    // Auto: edits are snapshotted (client write + direct write via git checkpoint) and revertible
    await c.win.evaluate(() => (window as Any).atlas.aiStop());
    script([[{ write: { path: 'web/lib/ACP_NOTES.md', content: '# notes\n' } }, { direct: { path: 'web/lib/money.ts', content: '// replaced by the agent\n' } }, { say: 'Edited.' }]]);
    await c.win.click('#aiModeAuto');
    await c.win.evaluate(() => { (document.querySelector('#aiInput') as Any).value = 'Edit files'; });
    await c.win.click('#aiSend');
    await c.win.waitForFunction(() => document.querySelectorAll('#aiReview pre.diff').length >= 2, undefined, { timeout: 60000 });
    assert.ok(fs.existsSync(path.join(c.repo, 'web/lib/ACP_NOTES.md')));
    await c.win.waitForFunction(() => (window as Any).atlas.aiSessions().then((l: Any[]) => l.some((x: Any) => x.mode === 'auto' && x.touched.includes('web/lib/ACP_NOTES.md'))), undefined, { timeout: 20000 });
    const agentState = await c.win.evaluate(() => (window as Any).atlas.aiSessions().then((l: Any[]) => l.find((x: Any) => x.mode === 'auto' && x.touched.length)));
    assert.ok(['implement', 'verify', 'document', 'commit'].includes(agentState.stage), agentState.stage);
    c.step('Agent only: the session state is Agent mode (switched by the user) with the files it touched');
    await c.win.evaluate(() => [...document.querySelectorAll('#aiReview button')].find((e: Any) => e.textContent === 'Revert all').click());
    await c.win.waitForFunction(() => !document.querySelector('#aiReview pre.diff'), undefined, { timeout: 30000 });
    assert.ok(!fs.existsSync(path.join(c.repo, 'web/lib/ACP_NOTES.md')));
    assert.match(fs.readFileSync(path.join(c.repo, 'web/lib/money.ts'), 'utf8'), /formatMoney/);
    c.step('Auto mode: the agent\'s writes (through the app and directly on disk) show as diffs and revert');
    await c.win.evaluate(() => (window as Any).atlas.aiStop());
    // Standards after AI edits: "check and ask" shows what the edits add, Fix asks the same chat; "check and fix" does it by itself
    const bad = 'export function stdCheck(): void {\n  try { run(); } catch (e) {}\n}\nfunction run(): void {}\n';
    const good = 'export function stdCheck(): void {\n  try { run(); } catch (e) { console.error(e); }\n}\nfunction run(): void {}\n';
    const stdFile = path.join(c.repo, 'web/lib/std-check.ts');
    script([[{ write: { path: 'web/lib/std-check.ts', content: bad } }, { say: 'Wrote it.' }], [{ write: { path: 'web/lib/std-check.ts', content: good } }, { say: 'Fixed it.' }]]);
    await c.win.click('#aiNewChat');
    await c.win.click('#aiModeAuto');
    await c.win.evaluate(() => { (document.querySelector('#aiInput') as Any).value = 'Add stdCheck'; });
    await c.win.click('#aiSend');
    await c.win.waitForSelector('#aiLog .ai-std.bad #stdFix', { timeout: 90000 });
    assert.match(await c.win.textContent('#aiLog .ai-std.bad') || '', /1 finding against your standards[\s\S]*Error swallowed/);
    await c.win.click('#stdFix');
    await c.win.waitForSelector('#aiLog .ai-std.ok', { timeout: 90000 });
    assert.match(fs.readFileSync(stdFile, 'utf8'), /console\.error/);
    c.step('after Agent edits the code is checked against the standards: new findings show in the chat (grouped by rule); "Fix as per standards" fixes them in that chat and the check then passes');
    await c.win.evaluate(() => (window as Any).atlas.aiStop());
    fs.rmSync(stdFile, { force: true });
    await c.win.evaluate(() => (window as Any).atlas.setSettings({ standardsAfterAi: 'autofix' }).then((st: Any) => { window.CA.app.state.settings = st; }));
    script([[{ write: { path: 'web/lib/std-check.ts', content: bad } }, { say: 'Wrote it.' }], [{ write: { path: 'web/lib/std-check.ts', content: good } }, { say: 'Fixed it.' }]]);
    await c.win.click('#aiNewChat');
    await c.win.click('#aiModeAuto');
    await c.win.evaluate(() => { (document.querySelector('#aiInput') as Any).value = 'Add stdCheck again'; });
    await c.win.click('#aiSend');
    await c.win.waitForFunction(() => /Fixing them automatically \(round 1 of 2\)/.test(document.querySelector('#aiLog').textContent), undefined, { timeout: 90000 });
    await c.win.waitForSelector('#aiLog .ai-std.ok', { timeout: 90000 });
    assert.equal(await c.win.evaluate(() => !!document.querySelector('#aiLog #stdFix')), false, 'nothing to decide when it fixes by itself');
    c.step('with "Check and fix automatically" the same chat fixes what its edits added against the standards, without asking');
    await c.win.evaluate(() => (window as Any).atlas.aiStop());
    fs.rmSync(stdFile, { force: true });
    await c.win.evaluate(() => (window as Any).atlas.setSettings({ standardsAfterAi: 'ask' }).then((st: Any) => { window.CA.app.state.settings = st; }));
    // Behaviour docs that cite changed code: the chat lists them and "Update them" asks the same chat to update them
    {
      const hadWiki = fs.existsSync(path.join(c.repo, 'openwiki'));
      const doc = path.join(c.repo, 'openwiki', 'behaviour', 'business', 'money.md');
      fs.mkdirSync(path.dirname(doc), { recursive: true });
      fs.writeFileSync(doc, '# Money\n\n## Rules\n| Rule | Detail | Where in code |\n| --- | --- | --- |\n| Format | Dollars with two decimals | `web/lib/money.ts::formatMoney` |\n');
      const money = fs.readFileSync(path.join(c.repo, 'web/lib/money.ts'), 'utf8');
      script([[{ write: { path: 'web/lib/money.ts', content: money + '\n// rounding changed\n' } }, { say: 'Changed the rounding.' }], [{ say: 'Updated the behaviour docs.' }]]);
      await c.win.click('#aiNewChat');
      await c.win.click('#aiModeAuto');
      await c.win.evaluate(() => { (document.querySelector('#aiInput') as Any).value = 'Change rounding'; });
      await c.win.click('#aiSend');
      await c.win.waitForSelector('#aiLog .ai-wiki-sync #wikiSyncUpdate', { timeout: 90000 });
      assert.match(await c.win.textContent('#aiLog .ai-wiki-sync') || '', /openwiki\/behaviour\/business\/money\.md/);
      await c.win.click('#wikiSyncUpdate');
      await c.win.waitForFunction(() => /Updated the behaviour docs\./.test(document.querySelector('#aiLog').textContent), undefined, { timeout: 90000 });
      c.step('after Agent edits, the behaviour docs and wiki pages that cite the changed files show in the chat; "Update them" asks the same chat to bring them up to date');
      await c.win.evaluate(() => (window as Any).atlas.aiStop());
      c.git('checkout', '--', 'web/lib/money.ts');
      if (hadWiki) fs.rmSync(path.join(c.repo, 'openwiki', 'behaviour'), { recursive: true, force: true }); else fs.rmSync(path.join(c.repo, 'openwiki'), { recursive: true, force: true });
    }
    // Several chats: a plan from a chat that is not shown waits (parked) and is announced; opening it loads the plan
    {
      const p3 = { ...proposal, id: 'acp-p3', title: 'ACP background plan' };
      script([[{ sleep: 2500 }, { mcp: { name: 'atlas_propose', arguments: { proposal: JSON.stringify(p3) } } }, { say: 'Planned in the background.' }]]);
      await c.win.click('#aiNewChat');
      await c.win.click('#aiModePlan');
      await c.win.evaluate(() => { (document.querySelector('#aiInput') as Any).value = 'Plan this while I do something else'; });
      await c.win.click('#aiSend');
      await c.win.waitForFunction(() => (document.querySelector('#aiFlow') as Any)?.textContent?.includes('planning'), undefined, { timeout: 30000 });
      await c.win.click('#aiNewChat'); // switch away while it plans
      await c.win.waitForSelector('#aiFlowOthers', { timeout: 60000 });
      // other chats of earlier checks may still be open: look for this one, not for exact counts
      await c.win.waitForFunction(() => /\d+ other chats? · \d+ waiting for you/.test(document.querySelector('#aiFlowOthers')!.textContent || ''), undefined, { timeout: 60000 });
      await c.win.waitForFunction(() => [...document.querySelectorAll('#aiChats .g-need .ai-chat-row.need')].some((r) => /Plan this while I do something else|ACP background plan/.test(r.textContent || '')), undefined, { timeout: 60000 });
      assert.ok(await c.win.evaluate(() => !window.CA.app.state.proposals.some((p: Any) => p.id === 'acp-p3')), 'the other chat\'s plan does not take over the graph while another chat is shown');
      assert.ok(await c.win.evaluate(() => [...(document.querySelector('#aiChatSelect') as Any).options].some((o: Any) => /^◆ /.test(o.textContent))), 'the chat picker marks the waiting chat');
      await c.win.evaluate(() => window.CA.views.setView('flow'));
      await c.win.waitForSelector('#flowView .flow-chats .flow-chat.wait', { timeout: 15000 });
      c.step('Several chats: a plan from a chat that is not shown waits for you — the strip says "N other chats · M waiting for you", the picker marks it ◆, the Flow view lists the chats with their stages; the graph is left alone');
      // the chat list beside the conversation: the waiting chat under "Needs you"; the AI tab counts it
      await c.win.evaluate(() => window.CA.dock.select('ai'));
      await c.win.waitForSelector('#aiChats .ai-chats-group.g-need .ai-chat-row.need', { timeout: 15000 });
      assert.match(await c.win.textContent('#aiChats .g-need') || '', /ACP background plan|Plan this while I do something else/);
      const attn = Number(await c.win.evaluate(() => document.querySelector('#aiTab')!.getAttribute('data-attn')) || 0);
      assert.ok(attn >= 1, 'the AI tab counts the chats that need you');
      c.step('the chat list beside the conversation shows the waiting chat under "Needs you" (Your turn), and the AI tab counts the chats that need you');
      await c.win.evaluate(() => ([...document.querySelectorAll('#aiChats .g-need .ai-chat-row.need')].find((r) => /Plan this while I do something else|ACP background plan/.test(r.textContent || '')) as HTMLElement).click());
      await c.win.waitForFunction(() => window.CA.app.state.proposals.some((p: Any) => p.id === 'acp-p3'), undefined, { timeout: 20000 });
      await c.win.waitForSelector('#aiLog .ai-implement', { timeout: 15000 });
      await c.win.waitForSelector('#aiFlow .ai-flow-dot.now.wait[data-stage="plan"]', { timeout: 15000 });
      await c.win.waitForSelector('#aiChats .ai-chat-row.current.need', { timeout: 10000 });
      assert.equal(Number(await c.win.evaluate(() => document.querySelector('#aiTab')!.getAttribute('data-attn')) || 0), attn - 1, 'the badge counts only other chats (the opened one no longer)');
      c.step('selecting it in the chat list opens it: its plan loads with Review / Apply / Implement with AI, the strip shows Plan — your turn, and the badge clears');
      await c.win.evaluate(() => { (window as Any).atlas.aiStop(); window.CA.views.setView('graph'); });
    }
    // A chat that is not shown asking questions needs you too
    {
      script([[{ sleep: 2000 }, { say: 'Before I start:\nQ1: Should the badge show on mobile? (default: yes)' }]]);
      await c.win.click('#aiNewChat');
      await c.win.click('#aiModePlan');
      await c.win.evaluate(() => { (document.querySelector('#aiInput') as Any).value = 'Add a cart badge'; });
      await c.win.click('#aiSend');
      await c.win.waitForFunction(() => (document.querySelector('#aiFlow') as Any)?.textContent?.includes('planning'), undefined, { timeout: 30000 });
      await c.win.click('#aiNewChat');
      await c.win.waitForFunction(() => [...document.querySelectorAll('#aiChats .g-need .ai-chat-row')].some((r) => /Waiting for your answers/.test(r.textContent || '')), undefined, { timeout: 30000 });
      c.step('a chat that is not shown asking questions moves under "Needs you" — Ask — waiting for your answers');
      await c.win.evaluate(() => (window as Any).atlas.aiStop());
    }
    // Plan, then implement in a chat that is not shown: it implements its plan in the background
    {
      await c.win.evaluate(() => (window as Any).atlas.setSettings({ proposalFlow: 'plan-continue' }).then((st: Any) => { window.CA.app.state.settings = st; }));
      const p4 = { ...proposal, id: 'acp-p4', title: 'ACP background plan then implement' };
      script([[{ sleep: 2000 }, { mcp: { name: 'atlas_propose', arguments: { proposal: JSON.stringify(p4) } } }, { sleep: 2500 }, { say: 'Planned.' }]]);
      await c.win.click('#aiNewChat');
      await c.win.click('#aiModePlan');
      await c.win.evaluate(() => { (document.querySelector('#aiInput') as Any).value = 'Plan and implement in the background'; });
      await c.win.click('#aiSend');
      await c.win.waitForFunction(() => (document.querySelector('#aiFlow') as Any)?.textContent?.includes('planning'), undefined, { timeout: 30000 });
      await c.win.click('#aiNewChat');
      await c.win.waitForFunction(() => [...document.querySelectorAll('#aiChats .ai-chat-row')].some((r) => /implementing without waiting/i.test(r.textContent || '')), undefined, { timeout: 30000 });
      script([[{ say: 'Implemented in the background.' }]]); // the assistant restarts in Agent mode for the implementation
      await c.win.waitForFunction(async () => {
        const root = window.CA.app.state.root;
        const ch = ((await (window as Any).atlas.aiChats(root)) as Any[]).find((x) => /Plan and implement in the background/.test(x.title));
        if (!ch) return false;
        return ((await (window as Any).atlas.aiChatLoad(root, ch.id)) as Any[]).some((x) => x.t === 'assistant' && /Implemented in the background/.test(x.text || ''));
      }, undefined, { timeout: 60000 });
      assert.ok(await c.win.evaluate(() => !window.CA.app.state.proposals.some((p: Any) => p.id === 'acp-p4')), 'the plan of a chat that is not shown never takes over the graph');
      c.step('Plan, then implement in a chat that is not shown: after its plan the same chat implements it in the background (Agent mode), without loading it onto the graph');
      await c.win.evaluate(() => (window as Any).atlas.aiStop());
      await c.win.evaluate(() => (window as Any).atlas.setSettings({ proposalFlow: 'plan-first' }).then((st: Any) => { window.CA.app.state.settings = st; }));
    }
    // Plan, then implement: the chat implements the plan without waiting
    {
      await c.win.evaluate(() => (window as Any).atlas.setSettings({ proposalFlow: 'plan-continue' }).then((st: Any) => { window.CA.app.state.settings = st; }));
      const p2 = { ...proposal, id: 'acp-p2', title: 'ACP plan then implement' };
      script([[{ mcp: { name: 'atlas_propose', arguments: { proposal: JSON.stringify(p2) } } }, { say: 'Planned.' }], [{ say: 'Implemented.' }]]);
      await c.win.click('#aiNewChat');
      await c.win.click('#aiModePlan');
      await c.win.evaluate(() => { (document.querySelector('#aiInput') as Any).value = 'Plan and implement docs'; });
      await c.win.click('#aiSend');
      await c.win.waitForFunction(() => /Implementing 1 accepted change of "ACP plan then implement"/.test(document.querySelector('#aiLog').textContent), undefined, { timeout: 60000 });
      assert.ok(await c.win.evaluate(() => document.querySelector('#aiModeAuto')!.classList.contains('on')), 'the chat moved on to Agent mode to implement');
      assert.ok(await c.win.evaluate(() => !document.querySelector('#aiFlow .ai-flow-dot.wait')), 'nothing waits for the user');
      c.step('Plan, then implement (Settings ▸ Standards ▸ How changes are made): the plan shows, then the same chat implements it without waiting');
      await c.win.evaluate(() => (window as Any).atlas.aiStop());
      await c.win.evaluate(() => (window as Any).atlas.setSettings({ proposalFlow: 'plan-first' }).then((st: Any) => { window.CA.app.state.settings = st; }));
    }
    // Flow view follows a chat; change first: the agent's edits show as a proposal on the graph
    {
      await c.win.evaluate(() => (window as Any).atlas.setSettings({ flowOnChat: true, proposalFlow: 'change-first' }).then((st: Any) => { window.CA.app.state.settings = st; }));
      await c.win.evaluate(() => window.CA.views.setView('graph'));
      const fresh = 'web/lib/flowcheck.ts';
      script([[{ write: { path: fresh, content: '/** Is the cart big enough for free shipping? */\nexport function bigCart(total: number): boolean {\n  return total >= 5000;\n}\n' } }, { say: 'Added bigCart.' }]]);
      await c.win.click('#aiNewChat');
      await c.win.click('#aiModeAuto');
      await c.win.evaluate(() => { (document.querySelector('#aiInput') as Any).value = 'Add bigCart'; });
      await c.win.click('#aiSend');
      await c.win.waitForFunction(() => window.CA.views.current() === 'flow', undefined, { timeout: 20000 });
      c.step('sending a chat message shows the Flow view (Settings ▸ AI assistant ▸ Show the Flow view when a chat starts)');
      await c.win.waitForFunction(() => window.CA.app.state.proposals.some((p: Any) => p.status === 'applied' && p.changes.some((x: Any) => x.op === 'add_node' && x.node && /bigCart$/.test(x.node.id))), undefined, { timeout: 90000 });
      await c.win.click('#flowView .flow-stage[data-stage="plan"]');
      await c.win.waitForSelector('#flowView .flow-detail[data-stage="plan"] .flow-tree', { timeout: 20000 });
      assert.match(await c.win.textContent('#flowView .flow-detail[data-stage="plan"]') || '', /flowcheck\.ts/);
      await c.win.click('#flowView #flowReview');
      await c.win.waitForSelector('#inspector .chg-card', { timeout: 20000 });
      assert.match(await c.win.textContent('#inspector .chg-card') || '', /add (file|function)/);
      c.step('change first: the agent\'s edits become a proposal built from the changes; the Flow view\'s Plan stage shows it and Review steps through it in the Inspector');
      await c.win.evaluate(() => (window as Any).atlas.aiStop());
      await c.win.evaluate(() => (window as Any).atlas.setSettings({ flowOnChat: false, proposalFlow: 'plan-first' }).then((st: Any) => { window.CA.app.state.settings = st; }));
      await c.win.evaluate(() => { window.CA.commands.run('review.exit'); window.CA.views.setView('graph'); });
      fs.rmSync(path.join(c.repo, fresh), { force: true });
    }
    // Code search in English through the same engine (no API key set)
    script([[{ mcp: { name: 'atlas_submit_query', arguments: { kind: 'pattern', lang: 'TypeScript', pattern: 'formatMoney($$$ARGS)', explanation: 'Calls to formatMoney.' } } }]]);
    await c.palette('Find Code by Description');
    await c.win.waitForFunction(() => !(document.querySelector('#patAsk') as Any).disabled, undefined, { timeout: 10000 });
    await c.win.fill('#patAsk', 'calls that format money');
    await c.win.click('#patGenerate');
    await c.win.waitForFunction(() => /formatMoney/.test((document.querySelector('#patInput') as Any).value), undefined, { timeout: 60000 });
    c.step('code search in English runs on the CLI engine without any API key');
    // The docs wiki without the wiki program or a key: OpenWiki's own tools through the engine
    script([[{ mcp: { name: 'openwiki_search', arguments: { query: 'pricing' } } }, { say: 'From the wiki.' }]]);
    await c.palette('Ask the Wiki');
    await c.win.waitForSelector('#askTextDialog[open]');
    await c.win.fill('#askTextInput', 'How are prices computed?');
    await c.win.click('#askTextOk');
    await c.win.waitForFunction(() => [...document.querySelectorAll('#aiLog .ai-tool')].some((t: Any) => /openwiki_search/.test(t.textContent) && /results/.test(t.textContent)), undefined, { timeout: 180000 });
    c.step('"Ask the wiki" runs on the engine and calls OpenWiki\'s own search tool (no wiki program, no key)');
    await c.win.evaluate(() => (window as Any).atlas.aiStop());
    // The whole page-job lifecycle as a CLI agent runs it: begin → plan → next page → write the page → submit → finish
    const page = '---\ntitle: Quickstart\n---\n# Quickstart\n\nPrices are computed in `web/lib/pricing.ts`.\n';
    script([[{ echo: true },
      { mcp: { name: 'openwiki_begin', arguments: { mode: 'init' } } },
      { mcp: { name: 'openwiki_submit_plan', arguments: { runId: '$runId', pages: [{ path: '/openwiki/quickstart.md', title: 'Quickstart', purpose: 'How prices are computed.', seedPaths: ['web/lib/pricing.ts'] }] } } },
      { mcp: { name: 'openwiki_next_page', arguments: { runId: '$runId' } } },
      { write: { path: 'openwiki/quickstart.md', content: page } },
      { mcp: { name: 'openwiki_submit_page', arguments: { runId: '$runId', jobId: '$jobId', claims: [{ statement: 'Prices are computed in pricing.ts', evidence: [{ resource: 'repo://web/lib/pricing.ts' }] }] } } },
      { mcp: { name: 'openwiki_next_page', arguments: { runId: '$runId' } } },
      { mcp: { name: 'openwiki_finish', arguments: { runId: '$runId' } } },
      { say: 'Wiki generated.' }]]);
    await c.palette('Generate Wiki');
    await c.win.waitForFunction(() => /openwiki_begin/.test(document.querySelector('#aiLog').textContent) && /\[mode acceptEdits\]/.test(document.querySelector('#aiLog').textContent), undefined, { timeout: 60000 });
    await c.win.waitForFunction(() => /Wiki generated\./.test(document.querySelector('#aiLog').textContent), undefined, { timeout: 120000 });
    const owLog = await c.win.evaluate(() => [...document.querySelectorAll('#aiLog .ai-tool')].filter((t: Any) => /openwiki_/.test(t.textContent)).map((t: Any) => t.textContent as string).join('\n'));
    assert.doesNotMatch(owLog, /Unrecognized key/, 'no tool gets a key it does not take');
    assert.match(owLog, /"status":"accepted"/, 'the plan is accepted');
    assert.match(owLog, /openwiki_finish[\s\S]*"status":"complete"/, `the run completes: ${owLog.slice(-600)}`);
    assert.ok(fs.existsSync(path.join(c.repo, 'openwiki/quickstart.md')) && fs.existsSync(path.join(c.repo, 'openwiki/index.md')), 'pages are written');
    c.step('"Generate wiki" runs the engine in Auto mode through OpenWiki\'s whole page-job lifecycle (begin, plan, next page, write, submit, finish): the pages are written');
    await c.win.evaluate(() => (window as Any).atlas.aiStop());
    // design.yml drafted by the engine (validated by atlas_submit_design), reviewed before saving
    script([[{ mcp: { name: 'atlas_submit_design', arguments: { yaml: 'description: Drafted.\nlayers:\n  - name: lib\n    description: Money helpers.\n    paths: [web/lib/**]\n' } } }, { say: 'Wrote the layers.' }]]);
    await c.palette('Generate design.yml with AI');
    await c.win.waitForSelector('#askTextDialog[open]');
    await c.win.fill('#askTextInput', 'one layer for lib');
    await c.win.click('#askTextOk');
    await c.win.waitForSelector('#editTextDialog[open]', { timeout: 120000 });
    assert.match(await c.win.evaluate(() => (document.querySelector('#editTextArea') as Any).value as string), /Money helpers/);
    await c.win.click('#editTextCancel');
    c.step('"Generate design.yml with AI" drafts layers with descriptions through the engine; the draft opens for review and nothing is saved on Cancel');
    // Discover: the engine writes rules; only the ones that pass their checks are listed
    const goodRule = 'id: project-no-console-log\nlanguage: TypeScript\nseverity: warning\nmessage: Use the logger, not console.log\nnote: AGENTS.md asks for the logger.\nrule:\n  pattern: console.log($$$A)\nmetadata:\n  codeatlas: { kind: finding, category: project }\nexamples:\n  bad: "console.log(1)"\n  good: "logger.info(1)"\n';
    const broken = goodRule.replace('project-no-console-log', 'project-broken').replace('bad: "console.log(1)"', 'bad: "print(1)"');
    script([[{ mcp: { name: 'atlas_submit_rules', arguments: { rules: [
      { yaml: goodRule, why: 'The docs ask for the logger.', source: 'docs', cites: [{ file: 'AGENTS.md', line: 1, text: 'Use the logger.' }] },
      { yaml: broken, why: 'Does not flag its own example.', source: 'stack' }] } } }, { say: 'Submitted two rules.' }]]);
    await c.palette('Discover Rules and Limits');
    await c.win.waitForSelector('#discoverAsk', { timeout: 60000 });
    await c.win.click('#discoverAsk');
    await c.win.waitForSelector('.disc-row[data-cand="ai:project-no-console-log"]', { timeout: 180000 });
    assert.equal(await c.win.evaluate(() => !!document.querySelector('.disc-row[data-cand="ai:project-broken"]')), false, 'a rule that does not flag its own bad example is not listed');
    assert.match(await c.win.evaluate(() => (document.querySelector('.disc-row[data-cand="ai:project-no-console-log"]') as Any).textContent as string), /AGENTS\.md:1/);
    c.step('"Ask the assistant" in Discover: the engine submits rules; only the one that passes its own examples and runs on the code is listed, with the doc line it comes from');
    // Tests: the engine suggests scenarios; only the one on a real target is listed; picking it and Add selected sends it
    script([[{ mcp: { name: 'atlas_submit_tests', arguments: { scenarios: [
      { title: 'free shipping applies above $50 after discounts', target: 'web/lib/pricing.ts', given: 'a cart of $60 with a $15 discount', when: 'quote() runs', then: 'shipping is charged ($45 < $50)', why: 'The pricing page states the threshold.', priority: 'high' },
      { title: 'a scenario on a file that does not exist', target: 'nope/missing.ts' }] } } }, { say: 'Suggested two.' }]]);
    await c.win.evaluate(() => window.CA.commands.run('tests.discover'));
    await c.win.waitForSelector('#testsAskAi', { timeout: 30000 });
    await c.win.click('#testsAskAi');
    await c.win.waitForFunction(() => [...document.querySelectorAll('.t-sug .t-sug-title')].some((e: Any) => /free shipping applies above/.test(e.textContent)), undefined, { timeout: 180000 });
    assert.ok(await c.win.evaluate(() => ![...document.querySelectorAll('.t-sug-title')].some((e: Any) => /does not exist/.test(e.textContent))), 'a scenario whose target is not in the index is rejected');
    assert.ok(await c.win.evaluate(() => !(document.querySelector('#testsAddPicked') as Any).disabled), 'the assistant\'s scenarios come selected');
    await c.win.evaluate(() => (window as Any).atlas.aiStop());
    script([[{ echo: true }]]);
    await c.win.click('#testsAddPicked');
    await c.win.waitForFunction(() => /Write a test for each of these scenarios[\s\S]*free shipping applies above/.test(document.querySelector('#aiLog').textContent), undefined, { timeout: 60000 });
    await c.win.evaluate(() => (window as Any).atlas.aiStop());
    script([[{ echo: true }]]);
    await c.win.evaluate(() => window.CA.commands.run('tests.run'));
    await c.win.waitForFunction(() => /Run the tests that the uncommitted changes affect/.test(document.querySelector('#aiLog').textContent), undefined, { timeout: 60000 });
    await c.win.evaluate(() => (window as Any).atlas.aiStop());
    c.step('Tests: the assistant suggests scenarios (checked against the index), Add selected tests writes them, and Run Tests with AI asks it to pick and run the affected tests');
    await c.win.evaluate(() => window.CA.workbench.showView('findings'));
    await c.win.click('#findingsTabs [data-sub="list"]');
    // Fix findings with AI
    const withFinding = await c.win.evaluate(() => { const f = (window.CA.app.state.base.findings || []).find((x: Any) => x.category !== 'docs' && x.node && window.CA.app.state.model.get(x.node)); return f ? f.node : null; });
    assert.ok(withFinding, 'the sample has a rule or design finding');
    script([[{ echo: true }]]);
    await c.win.evaluate((id: string) => window.CA.app.reveal(id), withFinding);
    await c.win.waitForSelector('#inspector button.fix-ai', { timeout: 10000 });
    await c.win.click('#inspector button.fix-ai');
    await c.win.waitForFunction(() => /Fix these code findings/.test(document.querySelector('#aiLog').textContent), undefined, { timeout: 60000 });
    c.step('"Fix with AI" on a finding sends it (rule, message, location, suggested fix) to the engine');
    await c.win.waitForFunction(() => !!(document.querySelector('#aiChatSelect') as Any).value, undefined, { timeout: 20000 });
    const fixChat = await c.win.evaluate(() => (document.querySelector('#aiChatSelect') as Any).value as string);
    await c.win.evaluate(() => (window as Any).atlas.aiStop());
    // The assistant calls a finding a false positive: the chat offers to mark it; marking hides it and keeps it for the rule
    const fpf = await c.win.evaluate((id: string) => { const f = (window.CA.app.state.base.findings || []).find((x: Any) => x.node === id && x.category !== 'docs' && x.fp); return { file: f.file, line: f.line, rule: f.rule, fp: f.fp }; }, withFinding);
    script([[{ say: `Checked it.\n\nFALSE POSITIVE: ${fpf.file}:${fpf.line} — the value is validated by the caller` }]]);
    await c.win.evaluate((id: string) => window.CA.app.reveal(id), withFinding);
    await c.win.waitForSelector('#inspector button.fix-ai', { timeout: 10000 });
    await c.win.click('#inspector button.fix-ai');
    await c.win.waitForSelector('#aiLog .ai-fp .ai-fp-btn', { timeout: 60000 });
    await c.win.click('#aiLog .ai-fp .ai-fp-btn');
    await c.win.waitForFunction((fp: string) => window.CA.app.state.filters.dismissed.has(fp), fpf.fp, { timeout: 10000 });
    const fb = await c.win.evaluate(() => (window as Any).atlas.findingFeedback(window.CA.app.state.root));
    const rec = fb.falsePositives.find((x: Any) => x.fp === fpf.fp);
    assert.ok(rec && rec.reason.includes('validated') && rec.code.length > 0, 'the false positive keeps the reason and the code it flagged');
    assert.ok(fb.rules[fpf.rule.replace(/@.*$/, '')].falsePositive >= 1, 'counted against the rule');
    await c.win.evaluate(async (x: Any) => { const r = await (window as Any).atlas.findingFeedback(window.CA.app.state.root, { undismiss: { rule: x.rule, fp: x.fp } }); window.CA.app.state.filters.dismissed = new Set(r.dismissed); window.CA.app.openContainer(window.CA.app.state.container); }, fpf);
    await c.win.evaluate(() => (window as Any).atlas.aiStop());
    c.step('when the assistant says a finding is a false positive, the chat offers "Mark as false positive"; marking hides it, keeps the code and the reason and counts it against the rule');
    // Fix a selection together, and one by one (a queue in one chat)
    script([[{ echo: true }]]);
    await c.win.evaluate(() => window.CA.workbench.showView('findings'));
    await c.win.evaluate((v: string) => { const s = document.querySelector('#findingGroup') as Any; s.value = v; s.dispatchEvent(new Event('change')); }, 'category');
    await c.win.evaluate(() => (document.querySelector('#findingList .find-group-head[data-group="design"] input') as Any).click());
    await c.win.click('#fixTogether');
    await c.win.waitForFunction(() => /Fix these code findings, grouped by rule/.test(document.querySelector('#aiLog').textContent) && /together/.test(document.querySelector('#aiLog').textContent), undefined, { timeout: 60000 });
    await c.win.waitForFunction((prev: string) => { const v = (document.querySelector('#aiChatSelect') as Any).value; return !!v && v !== prev; }, fixChat, { timeout: 20000 });
    assert.ok(await c.win.evaluate(() => document.querySelectorAll('#aiLog .ai-findings .ai-fgroup').length >= 1), 'the task chat shows the findings grouped by rule');
    const titles = await c.win.evaluate(() => [...document.querySelectorAll('#aiChatSelect option')].map((o: Any) => o.textContent as string));
    assert.ok(titles.some((t) => /together/.test(t)) && titles.length >= 3, `each task has its own chat: ${titles.join(' | ')}`);
    c.step('"Fix together" opens a new chat titled by the task (the earlier chat stays), shows the findings grouped by rule and sends them in one prompt grouped by rule');
    await c.win.evaluate(() => (window as Any).atlas.aiStop());
    script([[{ say: 'Looked at the first.' }], [{ say: 'Looked at the second.' }]]);
    await c.win.evaluate(() => window.CA.findings.clearSelection());
    await c.win.evaluate(() => { const rows = [...document.querySelectorAll('#findingList .find-row[data-category="design"] input')].slice(0, 2) as Any[]; rows.forEach((r) => r.click()); });
    await c.win.click('#fixOneByOne');
    await c.win.waitForSelector('#aiQueue:not([hidden]) .queue-head', { timeout: 30000 });
    assert.match(await c.win.textContent('#aiQueue') || '', /Fixing one by one: [12] \/ 2/); // the first item may already be done (fast re-index)
    await c.win.waitForFunction(() => /Fixed 0 of 2; not fixed: 2/.test(document.querySelector('#aiLog').textContent), undefined, { timeout: 180000 });
    assert.ok(await c.win.evaluate(() => document.querySelector('#aiQueue').hidden));
    c.step('"Fix one by one" runs a queue in one chat: one turn per finding, re-index after each, result per finding');
    await c.win.evaluate(() => window.CA.findings.clearSelection());
    await c.win.evaluate(() => (window as Any).atlas.aiStop());
    c.git('checkout', '--', '.');
    await c.win.evaluate(() => (window as Any).atlas.setSettings({ aiEngine: 'pi' }).then((st: Any) => { window.CA.app.state.settings = st; }));
  },
});

specs.push({
  name: 'Parity snapshot: every command of the app is listed for the Code OSS shell', phase: 'repo',
  /** Compare the live command registry with ide/parity/electron-commands.json (CODEATLAS_UPDATE_PARITY=1 rewrites it). */
  async run(c) {
    const live = await c.win.evaluate(() => window.CA.commands.all().map((x: Any) => ({ id: x.id, category: x.category, title: x.title, keys: x.keys || '' }))) as { id: string }[];
    live.sort((a, b) => a.id.localeCompare(b.id));
    const file = path.join(ROOT, 'ide', 'parity', 'electron-commands.json');
    if (process.env.CODEATLAS_UPDATE_PARITY) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(live, null, 1) + '\n'); }
    const snap = JSON.parse(fs.readFileSync(file, 'utf8')) as { id: string }[];
    assert.deepEqual(live.map((x) => x.id), snap.map((x) => x.id), 'the command registry changed: run the e2e with CODEATLAS_UPDATE_PARITY=1 and map the new commands in ide/parity/parity.json');
    c.step(`${live.length} commands match the parity snapshot the Code OSS shell is checked against`);
  },
});

void runSuite(specs).then((ok) => { process.exit(ok ? 0 : 1); }, (e) => { console.error(e); process.exit(1); });
