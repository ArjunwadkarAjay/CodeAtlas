// Build helper: copy static renderer assets and vendored graph libraries into dist/web.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
  'highlight.min.js': join(root, 'node_modules', '@highlightjs', 'cdn-assets', 'highlight.min.js'),
};
for (const [name, from] of Object.entries(vendor)) cpSync(from, join(out, 'vendor', name));
console.log('assets copied to', out);
