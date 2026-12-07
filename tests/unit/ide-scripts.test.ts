/*
 * The Code OSS shell stays maintainable: product.json is overlaid (not edited),
 * Copilot is dropped from every list, the patch list stays within its budget,
 * every patch explains why it exists, and the extension asks for the API
 * proposals it uses; its strings are localized from the app's i18n catalogs.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

const ROOT = path.join(__dirname, '..', '..', '..', '..');
const IDE = path.join(ROOT, 'ide');
/** At most this many patches to upstream (ADR 0043). */
const PATCH_BUDGET = 5;

/** Import an ES module script from CommonJS tests. */
const load = (rel: string) => import(path.join(IDE, rel)) as Promise<any>; // eslint-disable-line @typescript-eslint/no-explicit-any

test('the product overlay brands Code Atlas, uses Open VSX and makes Code Atlas the chat agent', async () => {
  const { overlayProduct } = await load('scripts/prepare.mjs');
  const upstream = {
    nameShort: 'Code - OSS', applicationName: 'code-oss', builtInExtensions: [{ name: 'GitHub.copilot-chat' }, { name: 'ms-vscode.js-debug' }],
    trustedExtensionAuthAccess: { github: ['GitHub.copilot-chat', 'vscode.github'] }, builtInExtensionsEnabledWithAutoUpdates: ['GitHub.copilot-chat'],
    defaultChatAgent: { chatExtensionId: 'GitHub.copilot-chat', entitlementUrl: 'https://api.github.com/copilot_internal/user' },
  };
  const overlay = JSON.parse(fs.readFileSync(path.join(IDE, 'product.overlay.json'), 'utf8'));
  const p = overlayProduct(upstream, overlay);
  assert.equal(p.nameShort, 'Code Atlas');
  assert.equal(p.applicationName, 'codeatlas');
  assert.match(p.extensionsGallery.serviceUrl, /open-vsx\.org/);
  assert.equal(p.defaultChatAgent.chatExtensionId, 'codeatlas.codeatlas');
  // extensionId is upstream's separate completions extension: "extension unification" disables it, so it must not be ours.
  assert.notEqual(p.defaultChatAgent.extensionId.toLowerCase(), p.defaultChatAgent.chatExtensionId.toLowerCase());
  assert.equal(p.defaultChatAgent.entitlementUrl, '', 'no entitlement service: no Copilot setup or sign-in');
  assert.ok(p.defaultChatAgent.provider.default.id, 'the account service still finds its provider shape');
  assert.deepEqual(p.builtInExtensions.map((e: { name: string }) => e.name), ['ms-vscode.js-debug']);
  assert.deepEqual(p.trustedExtensionAuthAccess.github, ['vscode.github']);
  assert.deepEqual(p.builtInExtensionsEnabledWithAutoUpdates, []);
  assert.equal(JSON.stringify(p).match(/copilot_internal|GitHub\.copilot/i), null, 'nothing points at Copilot');
});

test('patches stay within budget, are numbered, and say why they exist', async () => {
  const { patchFiles } = await load('scripts/prepare.mjs');
  const files: string[] = patchFiles();
  assert.ok(files.length <= PATCH_BUDGET, `${files.length} patches > budget ${PATCH_BUDGET}`);
  files.forEach((f, i) => {
    assert.match(path.basename(f), new RegExp(`^${String(i + 1).padStart(4, '0')}-`), 'patches are numbered without gaps');
    const text = fs.readFileSync(f, 'utf8');
    assert.match(text, /^Code Atlas patch \d{4} — .+\n\nWhy: /, `${path.basename(f)} starts with its reason`);
    assert.match(text, /^diff --git /m, `${path.basename(f)} has a diff`);
  });
});

test('the extension declares every API proposal it uses, and is the default chat participant', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(IDE, 'extensions', 'codeatlas', 'package.json'), 'utf8'));
  assert.equal(`${pkg.publisher}.${pkg.name}`, 'codeatlas.codeatlas', 'matches defaultChatAgent.chatExtensionId');
  assert.ok(pkg.enabledApiProposals.includes('defaultChatParticipant'));
  const def = pkg.contributes.chatParticipants.find((p: { isDefault?: boolean }) => p.isDefault);
  assert.ok(def, 'a default participant');
  assert.deepEqual(pkg.extensionKind, ['workspace'], 'runs beside the files (server in browser/remote)');
});

test('l10n: the manifest gets %key% placeholders with English and per-language messages from the app catalogs', async () => {
  const { nlsManifest, translate, runtimeBundle, vscodeLocale, loadCatalogs } = await load('scripts/l10n.mjs');
  const pkg = { contributes: {
    commands: [{ command: 'codeatlas.reindex', title: 'Re-index', category: 'Code Atlas' }, { command: 'codeatlas.x', title: 'Re-index' }],
    views: { 'codeatlas-docs': [{ id: 'codeatlas.docs', name: 'Docs' }] },
    configuration: { title: 'Code Atlas', properties: { 'codeatlas.a': { description: 'stays English' } } },
  } };
  const { pkg: out, en } = nlsManifest(pkg);
  assert.deepEqual({ en, titles: out.contributes.commands.map((c: { title: string }) => c.title), view: out.contributes.views['codeatlas-docs'][0].name, conf: out.contributes.configuration, ids: out.contributes.commands.map((c: { command: string }) => c.command) },
    { en: { 're.index': 'Re-index', docs: 'Docs' }, titles: ['%re.index%', '%re.index%'], view: '%docs%', conf: pkg.contributes.configuration, ids: ['codeatlas.reindex', 'codeatlas.x'] });
  assert.equal(pkg.contributes.commands[0].title, 'Re-index', 'the input is not changed');
  assert.deepEqual(translate(en, { 'Re-index': 'Neu indexieren' }), { 're.index': 'Neu indexieren' }, 'untranslated strings fall back to English');
  assert.deepEqual(runtimeBundle(new Set(['Docs', 'Overview', 'codeatlas.x']), { Docs: 'Doku', Overview: 'Übersicht' }), { Docs: 'Doku', Overview: 'Übersicht' });
  assert.equal(vscodeLocale('zh-CN'), 'zh-cn', 'the file names VS Code looks up (package.nls.zh-cn.json)');
  const cats = loadCatalogs();
  assert.ok(Object.keys(cats).length >= 12 && !('core' in cats) && !('en' in cats) && !('_meta' in cats.de), 'every translation catalog, without its _meta');
});
