import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as path from 'path';
import { pathToFileURL } from 'url';

const PLIST = `<?xml version="1.0"?>
<plist version="1.0">
<dict>
\t<key>CFBundleName</key>
\t<string>Electron</string>
\t<key>CFBundleIdentifier</key>
\t<string>com.github.Electron</string>
</dict>
</plist>`;

test('dev Electron.app is renamed to Code Atlas (plist patch is idempotent)', async () => {
  // tsc compiles import() to require() for CommonJS, which cannot load an .mjs file
  const dynImport = new Function('p', 'return import(p)') as (p: string) => Promise<unknown>;
  const mod = await dynImport(pathToFileURL(path.resolve(__dirname, '..', '..', '..', '..', 'scripts', 'brand-electron.mjs')).href) as { patchPlist(t: string, n?: string, e?: { executable?: string; identifier?: string }): string };
  const once = mod.patchPlist(PLIST);
  assert.match(once, /<key>CFBundleName<\/key>\s*<string>Code Atlas<\/string>/);
  assert.match(once, /<key>CFBundleDisplayName<\/key>\s*<string>Code Atlas<\/string>/, 'display name is added when missing');
  assert.match(once, /com\.github\.Electron/, 'bundle identifier is untouched');
  assert.equal(mod.patchPlist(once), once, 'running it again changes nothing');
  const full = mod.patchPlist(PLIST, 'Code Atlas', { executable: 'Code Atlas', identifier: 'dev.codeatlas.app' });
  assert.match(full, /<key>CFBundleExecutable<\/key>\s*<string>Code Atlas<\/string>/);
  assert.match(full, /<key>CFBundleIdentifier<\/key>\s*<string>dev\.codeatlas\.app<\/string>/);
});
