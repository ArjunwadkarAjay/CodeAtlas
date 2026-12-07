/*
 * Compile the prepared Code OSS checkout (client, built-in extensions and the
 * Code Atlas extension) for development and server-web use, with upstream's
 * own "compile-client" (gulp compile), which does not need the removed
 * Copilot extension. Release packaging (gulp vscode-<platform> /
 * vscode-reh-web-<platform>) is described in ide/README.md.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { UP, run, log, toolEnv } from './lib.mjs';

/** Compile the client and every built-in extension, then fetch upstream's marketplace built-ins (js-debug) when reachable. */
function compile() {
  const env = toolEnv({ VSCODE_SKIP_NODE_VERSION_CHECK: '1' });
  if (!fs.existsSync(path.join(UP, 'extensions', 'codeatlas', 'package.json'))) throw new Error('Run "npm run ide:prepare" first.');
  run('pnpm', ['run', 'compile-client'], { cwd: UP, env });
  try { run('pnpm', ['run', 'download-builtin-extensions'], { cwd: UP, env }); } catch { log('built-in marketplace extensions (js-debug) not downloaded; continuing without them'); }
  log('compiled');
}

compile();
