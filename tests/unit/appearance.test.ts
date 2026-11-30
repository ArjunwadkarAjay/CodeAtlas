import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ACCENTS, contrast, customAccentVars, inkFor, normalizeAppearance, schemeVars, validateScheme } from '../../src/shared/theme.js';
import { deleteScheme, importScheme, listSchemes } from '../../src/main/themes.js';
import { replyLanguage } from '../../src/shared/prompts.js';
import { LANGUAGES, nearest, setCatalog, t, translateText } from '../../src/renderer/js/i18n.js';

test('appearance: defaults, legacy theme and bad values', () => {
  assert.deepEqual(normalizeAppearance(undefined), { theme: 'system', accent: 'graphite', density: 'comfortable', scheme: '', language: 'system' });
  assert.equal(normalizeAppearance(undefined, 'dark').theme, 'dark');
  const a = normalizeAppearance({ theme: 'neon', accent: 'purple', density: 'tiny', scheme: '../x', language: 'klingon' });
  assert.deepEqual(a, { theme: 'system', accent: 'graphite', density: 'comfortable', scheme: '', language: 'system' });
  assert.equal(normalizeAppearance({ accent: '#C2410C' }).accent, '#c2410c');
  assert.equal(normalizeAppearance({ language: 'pt-BR' }).language, 'pt-BR');
});

test('accent: every preset and its ink reach AA on buttons; custom colours are made readable', () => {
  for (const a of ACCENTS) {
    assert.ok(contrast(a.light, inkFor(a.light)) >= 4.5, `${a.id} light`);
    assert.ok(contrast(a.dark, inkFor(a.dark)) >= 4.5, `${a.id} dark`);
    assert.ok(contrast(a.light, '#fafafa') >= 3, `${a.id} on the light panel`);
    assert.ok(contrast(a.dark, '#18181b') >= 3, `${a.id} on the dark panel`);
  }
  const pale = customAccentVars('#fde68a', false); // pale yellow is darkened until it reads on a light panel
  assert.ok(contrast(pale['--accent'], '#fafafa') >= 3);
  assert.ok(contrast(pale['--accent'], pale['--accent-ink']) >= 4.5);
  const dim = customAccentVars('#1e3a8a', true);
  assert.ok(contrast(dim['--accent'], '#18181b') >= 3);
});

test('colour scheme: validation accepts hex colours and known keys only', () => {
  const ok = validateScheme(JSON.stringify({ version: 1, name: 'Ocean', base: 'any', accent: '#0F766E', kinds: { class: '#2563eb' }, relations: { calls: '#123' }, proposal: { added: '#16a34a', addedBg: '#e5f5ea' }, impact: { seed: '#2563eb', 1: '#dc2626' } }));
  assert.ok(ok.ok);
  if (ok.ok) {
    assert.equal(ok.scheme.accent, '#0f766e');
    assert.deepEqual(schemeVars(ok.scheme, false), { '--added': '#16a34a', '--added-bg': '#e5f5ea', '--impact-seed': '#2563eb', '--impact-1': '#dc2626' });
  }
  /** Assert a scheme is refused with a reason matching the pattern. */
  const bad = (o: unknown, re: RegExp) => { const r = validateScheme(typeof o === 'string' ? o : JSON.stringify(o)); assert.ok(!r.ok && re.test(r.error), JSON.stringify(r)); };
  bad('{nope', /JSON/);
  bad({ version: 2, name: 'x' }, /version/);
  bad({ version: 1, name: '' }, /name/);
  bad({ version: 1, name: 'x', kinds: { class: 'red' } }, /hex/);
  bad({ version: 1, name: 'x', proposal: { glow: '#fff' } }, /Unknown key/);
  bad({ version: 1, name: 'x', script: 'alert(1)' }, /Unknown key/);
  bad({ version: 1, name: 'x', tokens: { '--font': '#fff' } }, /Unknown key/);
  bad('x'.repeat(70 * 1024), /64 KB/);
  // a dark-only scheme sets nothing in the light theme
  const dark = validateScheme(JSON.stringify({ version: 1, name: 'Night', base: 'dark', proposal: { added: '#00ff00' } }));
  assert.ok(dark.ok && Object.keys(schemeVars(dark.scheme, false)).length === 0 && schemeVars(dark.scheme, true)['--added'] === '#00ff00');
});

test('colour scheme files: import, list, replace and delete in the user data folder', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-themes-'));
  assert.deepEqual(listSchemes(dir), []);
  assert.ok(importScheme(dir, JSON.stringify({ version: 1, name: 'Ocean blue', kinds: { class: '#2563eb' } })).ok);
  assert.ok(!importScheme(dir, '{"version":1,"name":"x","accent":"blue"}').ok);
  assert.ok(importScheme(dir, JSON.stringify({ version: 1, name: 'Ocean blue', kinds: { class: '#0000ff' } })).ok);
  const list = listSchemes(dir);
  assert.equal(list.length, 1);
  assert.equal(list[0].kinds!.class, '#0000ff');
  assert.ok(deleteScheme(dir, 'Ocean blue'));
  assert.ok(!deleteScheme(dir, '../../etc/passwd'));
  assert.deepEqual(listSchemes(dir), []);
});

test('i18n: nearest language, fallback, placeholders, plurals and templates', () => {
  assert.equal(nearest('es-MX'), 'es');
  assert.equal(nearest('pt-PT'), 'pt-BR');
  assert.equal(nearest('zh-TW'), 'zh-CN');
  assert.equal(nearest('xx'), 'en');
  assert.equal(nearest(''), 'en');
  assert.ok(LANGUAGES.find((l) => l.code === 'ar')!.dir === 'rtl');
  setCatalog('es', { Settings: 'Ajustes', 'Saved {path}': 'Guardado {path}', '{n} files': { one: '{n} archivo', other: '{n} archivos' }, '{n} rules checked': '{n} reglas revisadas' });
  assert.equal(t('Settings'), 'Ajustes');
  assert.equal(t('Not in the catalog'), 'Not in the catalog');
  assert.equal(t('Saved {path}', { path: '/tmp/a.json' }), 'Guardado /tmp/a.json');
  assert.equal(t('{n} files', { n: 1 }), '1 archivo');
  assert.equal(t('{n} files', { n: 3 }), '3 archivos');
  assert.equal(translateText('  Settings '), '  Ajustes ');
  assert.equal(translateText('30 rules checked'), '30 reglas revisadas');
  assert.equal(translateText('src/app.ts'), 'src/app.ts');
  setCatalog('en', {});
  assert.equal(translateText('Settings'), 'Settings');
});

test('i18n: every catalog translates the core strings with the same placeholders', () => {
  const dir = path.join(__dirname, '..', '..', '..', '..', 'src', 'renderer', 'i18n');
  const core: string[] = JSON.parse(fs.readFileSync(path.join(dir, 'core.json'), 'utf8')).strings;
  /** The placeholders of a string. */
  const holes = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join();
  for (const l of LANGUAGES.filter((x) => x.code !== 'en')) {
    const cat = JSON.parse(fs.readFileSync(path.join(dir, `${l.code}.json`), 'utf8'));
    for (const k of core) {
      assert.ok(typeof cat[k] === 'string' && cat[k].trim(), `${l.code}: "${k}"`);
      assert.equal(holes(cat[k]), holes(k), `${l.code}: placeholders of "${k}"`);
    }
  }
});

test('AI replies in the UI language; English adds nothing', () => {
  assert.equal(replyLanguage('English'), '');
  assert.equal(replyLanguage(undefined), '');
  assert.match(replyLanguage('Spanish'), /Reply to the user in Spanish/);
});
