// Build helper: copy static renderer assets and vendored graph libraries into dist/web.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const out = join(root, 'dist', 'web', 'renderer');
mkdirSync(join(out, 'vendor'), { recursive: true });
cpSync(join(root, 'src', 'renderer', 'index.html'), join(out, 'index.html'));
rmSync(join(out, 'css'), { recursive: true, force: true });
cpSync(join(root, 'src', 'renderer', 'css'), join(out, 'css'), { recursive: true });
// Display-language catalogs: src/renderer/i18n/<code>.json → i18n/<code>.js (ES modules the renderer imports on demand).
rmSync(join(out, 'i18n'), { recursive: true, force: true });
mkdirSync(join(out, 'i18n'), { recursive: true });
const i18nSrc = join(root, 'src', 'renderer', 'i18n');
if (existsSync(i18nSrc)) {
  for (const f of readdirSync(i18nSrc).filter((x) => x.endsWith('.json'))) {
    const cat = JSON.parse(readFileSync(join(i18nSrc, f), 'utf8'));
    delete cat._meta;
    writeFileSync(join(out, 'i18n', f.replace(/\.json$/, '.js')), 'export default ' + JSON.stringify(cat) + ';\n');
  }
}
rmSync(join(out, 'assets'), { recursive: true, force: true });
cpSync(join(root, 'src', 'renderer', 'assets'), join(out, 'assets'), { recursive: true });
// App / dock / taskbar icon: PNG rendered from the SVG (Electron cannot load SVG icons).
try {
  const { Resvg } = require('@resvg/resvg-js');
  const svg = readFileSync(join(root, 'src', 'renderer', 'assets', 'code-atlas-app-icon.svg'), 'utf8');
  const png = new Resvg(svg, { fitTo: { mode: 'width', value: 1024 } }).render().asPng();
  mkdirSync(join(root, 'build'), { recursive: true });
  writeFileSync(join(root, 'build', 'icon.png'), png);
  writeFileSync(join(out, 'assets', 'icon.png'), png);
} catch (e) { console.warn('[code-atlas] app icon not rendered:', e.message); }
// Package directory of a dependency (some packages do not export package.json).
const pkgDir = (name) => {
  let d = dirname(require.resolve(name));
  while (!existsSync(join(d, 'package.json'))) d = dirname(d);
  return d;
};
const vendor = {
  'cytoscape.min.js': join(pkgDir('cytoscape'), 'dist', 'cytoscape.min.js'),
  'dagre.min.js': join(pkgDir('dagre'), 'dist', 'dagre.min.js'),
  'cytoscape-dagre.js': join(pkgDir('cytoscape-dagre'), 'cytoscape-dagre.js'),
  'xterm.js': join(pkgDir('@xterm/xterm'), 'lib', 'xterm.js'),
  'xterm.css': join(pkgDir('@xterm/xterm'), 'css', 'xterm.css'),
  'addon-fit.js': join(pkgDir('@xterm/addon-fit'), 'lib', 'addon-fit.js'),
};
for (const [name, from] of Object.entries(vendor)) cpSync(from, join(out, 'vendor', name));
// Monaco (MIT): the AMD build, minus the translations. Loaded lazily by js/editor.ts.
const monacoOut = join(out, 'vendor', 'monaco');
cpSync(join(join(root, 'node_modules', 'monaco-editor'), 'min', 'vs'), join(monacoOut, 'vs'), { recursive: true, filter: (src) => !/nls\.messages\.[\w-]+\.js$/.test(src) });
for (const f of ['LICENSE', 'ThirdPartyNotices.txt']) cpSync(join(join(root, 'node_modules', 'monaco-editor'), f), join(monacoOut, f));
// The editor worker must come from a same-origin file (strict CSP).
writeFileSync(join(monacoOut, 'worker.js'), "self.MonacoEnvironment = { baseUrl: new URL('./', self.location.href).href };\nimportScripts('./vs/base/worker/workerMain.js');\n");
console.log('assets copied to', out);
