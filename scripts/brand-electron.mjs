// Development only, macOS only: make the dev copy of Electron.app show up as "Code Atlas"
// (Dock, Cmd+Tab, app menu) with our icon instead of "Electron". macOS reads the name and
// icon from the app bundle, so `app.setName()` alone is not enough in dev. Packaged builds
// (electron-builder) already use productName and build/icon.png.
// Idempotent and best effort: it never fails `npm install` / `npm start`.
import { existsSync, readFileSync, writeFileSync, mkdirSync, rmSync, copyFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const NAME = 'Code Atlas';

/** Set CFBundleName / CFBundleDisplayName in an Info.plist text (adds the display name if missing). */
export function patchPlist(text, name = NAME) {
  let out = text;
  for (const key of ['CFBundleName', 'CFBundleDisplayName']) {
    const re = new RegExp(`(<key>${key}</key>\\s*<string>)[^<]*(</string>)`);
    if (re.test(out)) out = out.replace(re, `$1${name}$2`);
    else out = out.replace(/<dict>/, `<dict>\n\t<key>${key}</key>\n\t<string>${name}</string>`);
  }
  return out;
}

/** Patch the dev Electron bundle (name, icon, plist) so the dock and app switcher show Code Atlas on macOS. */
function main() {
  if (process.platform !== 'darwin' || process.env.CODEATLAS_SKIP_BRAND) return;
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const app = join(root, 'node_modules', 'electron', 'dist', 'Electron.app');
  const plist = join(app, 'Contents', 'Info.plist');
  if (!existsSync(plist)) return;
  let changed = false;

  const before = readFileSync(plist, 'utf8');
  const after = patchPlist(before);
  if (after !== before) { writeFileSync(plist, after); changed = true; }

  // Icon: build/icon.png (made by the build) -> electron.icns, once per source change.
  const png = join(root, 'build', 'icon.png');
  const icns = join(app, 'Contents', 'Resources', 'electron.icns');
  const stamp = join(app, 'Contents', 'Resources', '.codeatlas-icon');
  if (existsSync(png)) {
    const sig = String(readFileSync(png).length);
    const done = existsSync(stamp) ? readFileSync(stamp, 'utf8') : '';
    if (done !== sig) {
      const set = join(root, 'build', 'icon.iconset');
      rmSync(set, { recursive: true, force: true });
      mkdirSync(set, { recursive: true });
      let ok = true;
      for (const [size, file] of [[16, 'icon_16x16.png'], [32, 'icon_16x16@2x.png'], [32, 'icon_32x32.png'], [64, 'icon_32x32@2x.png'], [128, 'icon_128x128.png'], [256, 'icon_128x128@2x.png'], [256, 'icon_256x256.png'], [512, 'icon_256x256@2x.png'], [512, 'icon_512x512.png'], [1024, 'icon_512x512@2x.png']]) {
        const r = spawnSync('sips', ['-z', String(size), String(size), png, '--out', join(set, file)], { stdio: 'ignore' });
        if (r.status !== 0) { ok = false; break; }
      }
      const made = join(root, 'build', 'icon.icns');
      if (ok && spawnSync('iconutil', ['-c', 'icns', set, '-o', made], { stdio: 'ignore' }).status === 0) {
        copyFileSync(made, icns);
        writeFileSync(stamp, sig);
        changed = true;
      }
      rmSync(set, { recursive: true, force: true });
    }
  }

  if (changed) {
    // Re-seal the bundle (ad hoc) and make LaunchServices notice the new name and icon.
    spawnSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'ignore' });
    spawnSync('touch', [app], { stdio: 'ignore' });
    spawnSync('/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister', ['-f', app], { stdio: 'ignore' });
    console.log(`[code-atlas] dev Electron.app now shows as "${NAME}" in the Dock and app switcher`);
  }
}

try { if (import.meta.url === `file://${process.argv[1]}`) main(); } catch (e) { console.warn('[code-atlas] could not rename the dev Electron app:', e.message); }
