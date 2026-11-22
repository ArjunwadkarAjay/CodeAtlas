/*
 * Locations inside the app. Compiled code lives in dist/node/main/ (or
 * dist/test/src/main/ for tests); the app root is the nearest folder above
 * with Code Atlas' package.json.
 */
import * as fs from 'fs';
import * as path from 'path';

/** Walk up from `start` to the folder that holds package.json (the app root). */
function findRoot(start: string): string {
  let d = start;
  for (;;) {
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(d, 'package.json'), 'utf8')) as { name?: string };
      if (pkg.name === 'code-atlas') return d;
    } catch { /* keep walking */ }
    const up = path.dirname(d);
    if (up === d) return path.resolve(start, '..', '..', '..');
    d = up;
  }
}

export const APP_ROOT = findRoot(__dirname);
export const RENDERER_HTML = path.join(APP_ROOT, 'dist', 'web', 'renderer', 'index.html');
export const PRELOAD = path.join(APP_ROOT, 'dist', 'node', 'preload', 'preload.js');
export const SAMPLE_REPO = path.join(APP_ROOT, 'examples', 'sample-project');

let version: string | null = null;
/** Version string of the app from package.json. */
export function appVersion(): string {
  if (version) return version;
  try { version = (JSON.parse(fs.readFileSync(path.join(APP_ROOT, 'package.json'), 'utf8')) as { version: string }).version; } catch { version = '0.0.0'; }
  return version;
}
