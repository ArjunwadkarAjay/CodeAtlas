// Development only, macOS only: run the app from a branded COPY of Electron.app so the Dock,
// Cmd+Tab and the app menu say "Code Atlas" (not "Electron") with our icon. macOS takes the name
// from the bundle (folder, executable, CFBundleName/DisplayName, identifier) and caches it in
// LaunchServices, so patching node_modules/electron in place is not reliable. The copy lives in
// node_modules/.cache/codeatlas; node_modules/electron stays untouched. Packaged builds
// (electron-builder) already use productName and build/icon.png.
// Best effort: it never fails `npm install`; `npm start` falls back to plain Electron.
import { existsSync, readFileSync, writeFileSync, mkdirSync, rmSync, copyFileSync, renameSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const NAME = 'Code Atlas';
const ID = 'dev.codeatlas.app';
const LSREGISTER = '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister';
const STAMP_VERSION = '2';

/** Set (or add) one key of an Info.plist text. */
const setKey = (text, key, value) => {
  const re = new RegExp(`(<key>${key}</key>\\s*<string>)[^<]*(</string>)`);
  return re.test(text) ? text.replace(re, `$1${value}$2`) : text.replace(/<dict>/, `<dict>\n\t<key>${key}</key>\n\t<string>${value}</string>`);
};

/** Set CFBundleName / CFBundleDisplayName (and optionally the executable and identifier) in an Info.plist text. */
export function patchPlist(text, name = NAME, extra = {}) {
  let out = text;
  for (const key of ['CFBundleName', 'CFBundleDisplayName']) out = setKey(out, key, name);
  if (extra.executable) out = setKey(out, 'CFBundleExecutable', extra.executable);
  if (extra.identifier) out = setKey(out, 'CFBundleIdentifier', extra.identifier);
  return out;
}

/** Run a command; warn with its first error line when it fails. */
const run = (cmd, args) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8' });
  if (r.status !== 0) console.warn(`[code-atlas] ${cmd} ${args[0] || ''} failed: ${(r.stderr || r.error || '').toString().trim().split('\n')[0]}`);
  return r.status === 0;
};

/** Build .icns from build/icon.png into `icns`; true when made. */
function makeIcns(root, icns) {
  const png = join(root, 'build', 'icon.png');
  if (!existsSync(png)) return false;
  const set = join(root, 'build', 'icon.iconset');
  rmSync(set, { recursive: true, force: true });
  mkdirSync(set, { recursive: true });
  let ok = true;
  for (const [size, file] of [[16, 'icon_16x16.png'], [32, 'icon_16x16@2x.png'], [32, 'icon_32x32.png'], [64, 'icon_32x32@2x.png'], [128, 'icon_128x128.png'], [256, 'icon_128x128@2x.png'], [256, 'icon_256x256.png'], [512, 'icon_256x256@2x.png'], [512, 'icon_512x512.png'], [1024, 'icon_512x512@2x.png']]) {
    if (!run('sips', ['-z', String(size), String(size), png, '--out', join(set, file)])) { ok = false; break; }
  }
  const made = join(root, 'build', 'icon.icns');
  if (ok && run('iconutil', ['-c', 'icns', set, '-o', made])) copyFileSync(made, icns);
  else ok = false;
  rmSync(set, { recursive: true, force: true });
  return ok;
}

/** Path of the branded Electron binary (building the copy when needed); null off macOS or on failure. */
export function ensureBrandedApp() {
  if (process.platform !== 'darwin' || process.env.CODEATLAS_SKIP_BRAND) return null;
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const src = join(root, 'node_modules', 'electron', 'dist', 'Electron.app');
  if (!existsSync(join(src, 'Contents', 'Info.plist'))) return null;
  const app = join(root, 'node_modules', '.cache', 'codeatlas', `${NAME}.app`);
  const bin = join(app, 'Contents', 'MacOS', NAME);
  const stampFile = join(app, 'Contents', 'Resources', '.codeatlas-brand');
  const png = join(root, 'build', 'icon.png');
  const version = JSON.parse(readFileSync(join(root, 'node_modules', 'electron', 'package.json'), 'utf8')).version;
  const stamp = `${STAMP_VERSION}|${version}|${existsSync(png) ? readFileSync(png).length : 0}`;
  if (existsSync(bin) && existsSync(stampFile) && readFileSync(stampFile, 'utf8') === stamp) return bin;

  rmSync(app, { recursive: true, force: true });
  mkdirSync(dirname(app), { recursive: true });
  if (!run('ditto', [src, app])) return null; // keeps symlinks and permissions
  const plist = join(app, 'Contents', 'Info.plist');
  writeFileSync(plist, patchPlist(readFileSync(plist, 'utf8'), NAME, { executable: NAME, identifier: ID }));
  renameSync(join(app, 'Contents', 'MacOS', 'Electron'), bin);
  // Localized names override the plist: set them for every language Electron ships.
  const strings = `"CFBundleName" = "${NAME}";\n"CFBundleDisplayName" = "${NAME}";\n`;
  const res = join(app, 'Contents', 'Resources');
  for (const d of readdirSync(res)) if (d.endsWith('.lproj')) writeFileSync(join(res, d, 'InfoPlist.strings'), strings);
  makeIcns(root, join(res, 'electron.icns'));
  // Re-seal (ad hoc) and make LaunchServices and the Dock read the new name and icon.
  run('codesign', ['--force', '--deep', '--sign', '-', app]);
  run('touch', [app]);
  run(LSREGISTER, ['-f', app]);
  writeFileSync(stampFile, stamp);
  console.log(`[code-atlas] built the branded dev app: ${app}`);
  return bin;
}

try {
  if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) ensureBrandedApp();
} catch (e) { console.warn('[code-atlas] could not build the branded dev app:', e.message); }
