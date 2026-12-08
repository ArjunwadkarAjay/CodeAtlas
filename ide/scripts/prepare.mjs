/*
 * Prepare the fetched Code OSS checkout as Code Atlas, without editing upstream
 * by hand: reset it, install its dependencies, remove GitHub Copilot Chat,
 * overlay product.json, apply the numbered patches, and copy in the Code Atlas
 * extension, the engine (a copy of dist/node + rules/skills/schema, not a
 * bundle) and the icons. Re-running it gives the same result.
 *
 * Usage: node ide/scripts/prepare.mjs [--target desktop|web] [--skip-install]
 *   --target web   build native modules for the server's Node instead of Electron
 *                  (for machines that cannot download Electron headers; no desktop app)
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { IDE, ROOT, UP, PIN, run, log, toolEnv, copyDir } from './lib.mjs';
import { localize } from './l10n.mjs';

const args = process.argv.slice(2);
const target = args.includes('--target') ? args[args.indexOf('--target') + 1] : (process.env.CODEATLAS_IDE_TARGET || 'desktop');
const skipInstall = args.includes('--skip-install');

/** Extensions in upstream's checkout that Code Atlas leaves out (GitHub Copilot Chat). */
export const REMOVED_EXTENSIONS = ['copilot'];
/** Ids of removed extensions, filtered out of product.json lists. */
const REMOVED_IDS = /^github\.copilot/i;

/** Reset the checkout to the pinned commit; keeps the (ignored) installed dependencies and build output. */
function reset() {
  const head = run('git', ['-C', UP, 'rev-parse', 'HEAD'], { quiet: true }).trim();
  if (head !== PIN.commit) throw new Error(`ide/.upstream is at ${head}; run "npm run ide:fetch" (expected ${PIN.commit}).`);
  run('git', ['-C', UP, 'reset', '-q', '--hard'], { quiet: true }); // also clears a failed three-way patch (the checkout is the scripts' own)
  run('git', ['-C', UP, 'clean', '-fdq'], { quiet: true });
}

/** For a web-only build, build the root's native modules for the server's Node (local, never committed). */
function retargetNative() {
  if (target !== 'web') return;
  const pkgFile = path.join(UP, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));
  // Upstream's postinstall still fetches electron.d.ts for the original Electron version: fetch it first (github.com release asset).
  const types = path.join(UP, '.build', 'typings', 'electron.d.ts');
  if (!fs.existsSync(types)) {
    fs.mkdirSync(path.dirname(types), { recursive: true });
    run('curl', ['-sSfL', '-o', types, `https://github.com/electron/electron/releases/download/v${pkg.nativeBuild.target}/electron.d.ts`]);
  }
  const server = JSON.parse(fs.readFileSync(path.join(UP, 'remote', 'package.json'), 'utf8')).nativeBuild;
  pkg.nativeBuild = { runtime: 'node', target: server.target, disturl: server.disturl, buildFromSource: true, forceProcessConfig: true };
  fs.writeFileSync(pkgFile, JSON.stringify(pkg, null, 2) + '\n');
  log(`web target: native modules for Node ${server.target}`);
}

/** Install upstream's dependencies (frozen lockfile) while its workspace is still complete. */
function install(env) {
  const stamp = path.join(UP, 'node_modules', '.codeatlas-install');
  const want = `${PIN.commit} ${target}`;
  if (skipInstall || (fs.existsSync(stamp) && fs.readFileSync(stamp, 'utf8') === want)) { log('dependencies already installed'); return; }
  log('installing upstream dependencies (pnpm, frozen lockfile)');
  /** One frozen-lockfile pnpm install. */
  const pnpmInstall = () => run('pnpm', ['install', '--frozen-lockfile'], { cwd: UP, env: { ...env, PNPM_CONFIG_FROZEN_LOCKFILE: 'true', VSCODE_SKIP_NODE_VERSION_CHECK: '1' } });
  try { pnpmInstall(); } catch (e) {
    // Most often the ripgrep postinstall could not use api.github.com (blocked or rate-limited): seed its cache and retry once.
    if (!seedRipgrep(env)) throw e;
    log('retrying the install with the ripgrep cache seeded');
    pnpmInstall();
  }
  fs.writeFileSync(stamp, want);
}

/** Put the root package.json back after a web-target install, so the build tooling sees upstream's Electron version. */
function restoreRoot() {
  if (target === 'web') run('git', ['-C', UP, 'checkout', '--', 'package.json'], { quiet: true });
}

/** The ripgrep target triple the @vscode/ripgrep postinstall picks for this machine. */
function ripgrepTarget() {
  const a = process.arch;
  if (process.platform === 'darwin') return a === 'arm64' ? 'aarch64-apple-darwin' : 'x86_64-apple-darwin';
  if (process.platform === 'win32') return a === 'arm64' ? 'aarch64-pc-windows-msvc' : 'x86_64-pc-windows-msvc';
  return a === 'arm64' ? 'aarch64-unknown-linux-musl' : 'x86_64-unknown-linux-musl';
}

/**
 * Put each @vscode/ripgrep release asset where its postinstall looks first
 * (<tmp>/vscode-ripgrep-cache-<package version>/), downloading it from the
 * github.com release page instead of through api.github.com. Returns whether
 * anything was seeded.
 */
function seedRipgrep(env) {
  const store = path.join(UP, 'node_modules', '.pnpm');
  if (!fs.existsSync(store)) return false;
  let seeded = false;
  for (const d of fs.readdirSync(store).filter((n) => /^@vscode\+ripgrep@\d/.test(n))) {
    const pkg = path.join(store, d, 'node_modules', '@vscode', 'ripgrep');
    const post = path.join(pkg, 'lib', 'postinstall.js');
    if (!fs.existsSync(post)) continue;
    const version = (fs.readFileSync(post, 'utf8').match(/const VERSION = '([^']+)'/) || [])[1];
    const pkgVersion = JSON.parse(fs.readFileSync(path.join(pkg, 'package.json'), 'utf8')).version;
    if (!version) continue;
    const asset = `ripgrep-${version}-${ripgrepTarget()}${process.platform === 'win32' ? '.zip' : '.tar.gz'}`;
    const dir = path.join(os.tmpdir(), `vscode-ripgrep-cache-${pkgVersion}`);
    const file = path.join(dir, asset);
    if (fs.existsSync(file)) continue;
    fs.mkdirSync(dir, { recursive: true });
    log(`seeding ripgrep ${version} (${asset})`);
    run('curl', ['-sSfL', '-o', file, `https://github.com/microsoft/ripgrep-prebuilt/releases/download/${version}/${asset}`], { env });
    seeded = true;
  }
  return seeded;
}

/** Remove the extensions Code Atlas does not ship (after install, so the pnpm workspace stays intact). */
function removeExtensions() {
  for (const name of REMOVED_EXTENSIONS) fs.rmSync(path.join(UP, 'extensions', name), { recursive: true, force: true });
}

/** Overlay product.json: replace the overlay's top-level keys and drop removed extensions from every list. */
export function overlayProduct(product, overlay) {
  const out = { ...product, ...overlay };
  out.builtInExtensions = (product.builtInExtensions || []).filter((e) => !REMOVED_IDS.test(e.name));
  if (out.trustedExtensionAuthAccess && !Array.isArray(out.trustedExtensionAuthAccess)) {
    out.trustedExtensionAuthAccess = Object.fromEntries(Object.entries(out.trustedExtensionAuthAccess).map(([k, ids]) => [k, ids.filter((id) => !REMOVED_IDS.test(id))]));
  }
  delete out.extensionEnabledApiProposals; // the extension's own package.json lists its proposals
  return out;
}

/** Write the overlaid product.json. */
function product() {
  const file = path.join(UP, 'product.json');
  const overlay = JSON.parse(fs.readFileSync(path.join(IDE, 'product.overlay.json'), 'utf8'));
  const merged = overlayProduct(JSON.parse(fs.readFileSync(file, 'utf8')), overlay);
  fs.writeFileSync(file, JSON.stringify(merged, null, '\t') + '\n');
  // A development (unbuilt) web client takes its product configuration from product.overrides.json, not product.json.
  // Its version must be upstream's, or the client finds the Code Atlas extension's engine (^1.149) incompatible.
  const overrides = Object.fromEntries(Object.keys(overlay).map((k) => [k, merged[k]]));
  overrides.version = JSON.parse(fs.readFileSync(path.join(UP, 'package.json'), 'utf8')).version;
  fs.writeFileSync(path.join(UP, 'product.overrides.json'), JSON.stringify(overrides, null, '\t') + '\n');
}

/** The numbered patches, in order. */
export function patchFiles() {
  const dir = path.join(IDE, 'patches');
  return fs.readdirSync(dir).filter((f) => /^\d{4}-.+\.patch$/.test(f)).sort().map((f) => path.join(dir, f));
}

/** Apply every patch with a three-way merge; stop at the first that does not apply. */
function patches() {
  for (const p of patchFiles()) {
    log(`patch ${path.basename(p)}`);
    run('git', ['-C', UP, 'apply', '--3way', '--whitespace=nowarn', p]);
  }
}

/** Copy the engine into the extension: compiled dist/node, rules, skills, schema, a stub package.json, and its native dependencies. */
function engine(env) {
  const ext = path.join(UP, 'extensions', 'codeatlas');
  const core = path.join(ext, 'core');
  if (!fs.existsSync(path.join(ROOT, 'dist', 'node', 'core', 'service.js'))) run('npm', ['run', 'build'], { cwd: ROOT });
  fs.rmSync(core, { recursive: true, force: true });
  for (const d of ['main', 'shared', 'cli', 'pi', 'core']) copyDir(path.join(ROOT, 'dist', 'node', d), path.join(core, 'dist', 'node', d));
  for (const d of ['rules', 'skills', 'schema']) copyDir(path.join(ROOT, d), path.join(core, d));
  const app = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  // name "code-atlas" is how the engine finds its root (src/main/paths.ts); version feeds the index cache key.
  fs.writeFileSync(path.join(core, 'package.json'), JSON.stringify({ name: 'code-atlas', version: app.version, private: true, license: app.license, dependencies: app.dependencies }, null, 2) + '\n');
  const lock = path.join(ROOT, 'package-lock.json');
  if (fs.existsSync(lock)) fs.copyFileSync(lock, path.join(core, 'package-lock.json'));
  log('installing the engine\'s native dependencies (npm, outside the pnpm workspace)');
  run('npm', ['install', '--omit=dev', '--no-audit', '--no-fund'], { cwd: core, env });
}

/** Copy the Code Atlas extension (built by ide/extensions/codeatlas) into upstream's extensions folder, with the app's renderer modules (and index.html for the graph's icon sprite), its icon (the activity bar icon), the Codicon font and class names for its webviews, and its strings localized from the app's catalogs (l10n.mjs). */
function extension() {
  const src = path.join(IDE, 'extensions', 'codeatlas');
  if (!fs.existsSync(path.join(src, 'out', 'extension.js'))) run('node', [path.join(IDE, 'scripts', 'build-extension.mjs')], { cwd: ROOT });
  copyDir(src, path.join(UP, 'extensions', 'codeatlas'), new Set(['node_modules', 'src', 'tsconfig.json', 'README.md']));
  // The graph webview loads the app's compiled renderer modules as ES modules (and the icon sprite from index.html).
  copyDir(path.join(ROOT, 'dist', 'web'), path.join(UP, 'extensions', 'codeatlas', 'media', 'app'), new Set(['monaco']));
  // The activity bar icon is the app's own icon (monochrome, currentColor).
  fs.copyFileSync(path.join(ROOT, 'src', 'renderer', 'assets', 'code-atlas-icon.svg'), path.join(UP, 'extensions', 'codeatlas', 'media', 'atlas.svg'));
  // Codicons for the Code Search form and the Flow view (webviews cannot use the workbench's font).
  fs.copyFileSync(path.join(UP, 'src', 'vs', 'base', 'browser', 'ui', 'codicons', 'codicon', 'codicon.ttf'), path.join(UP, 'extensions', 'codeatlas', 'media', 'codicon.ttf'));
  // …and their class names (codicon-<name>) for the Flow view.
  fs.copyFileSync(path.join(UP, 'node_modules', '@vscode', 'codicons', 'dist', 'codicon.css'), path.join(UP, 'extensions', 'codeatlas', 'media', 'codicon.css'));
  // The manifest and runtime strings in every language of the app's catalogs.
  const cov = localize(path.join(UP, 'extensions', 'codeatlas'));
  log(`l10n: ${Object.keys(cov).length} languages`);
}

/** Render the Code Atlas logo into upstream's icon files (desktop, server, web manifest). */
async function icons() {
  const { Resvg } = await import(path.join(ROOT, 'node_modules', '@resvg', 'resvg-js', 'index.js'));
  const svg = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'assets', 'code-atlas-app-icon.svg'));
  /** The logo as a PNG of this width. */
  const png = (size) => new Resvg(svg, { fitTo: { mode: 'width', value: size } }).render().asPng();
  fs.writeFileSync(path.join(UP, 'resources', 'linux', 'code.png'), png(512));
  fs.writeFileSync(path.join(UP, 'resources', 'server', 'code-192.png'), png(192));
  fs.writeFileSync(path.join(UP, 'resources', 'server', 'code-512.png'), png(512));
  const manifest = path.join(UP, 'resources', 'server', 'manifest.json');
  const m = JSON.parse(fs.readFileSync(manifest, 'utf8'));
  m.name = 'Code Atlas'; m.short_name = 'Code Atlas';
  fs.writeFileSync(manifest, JSON.stringify(m, null, '\t') + '\n');
}

/** Run every step in order. */
async function main() {
  const env = toolEnv();
  reset();
  retargetNative();
  install(env);
  restoreRoot();
  removeExtensions();
  product();
  patches();
  extension();
  engine(env);
  await icons();
  log(`prepared Code Atlas on Code OSS ${PIN.tag} (${target})`);
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e.message || e); process.exit(1); });
