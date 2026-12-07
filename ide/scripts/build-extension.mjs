/*
 * Build the Code Atlas extension: compile ide/extensions/codeatlas/src with the
 * repository's TypeScript against upstream's vscode.d.ts (so ide/.upstream must
 * be fetched), into ide/extensions/codeatlas/out.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { IDE, ROOT, UP, run, log } from './lib.mjs';

/** Compile the extension. */
function build() {
  if (!fs.existsSync(path.join(UP, 'src', 'vscode-dts', 'vscode.d.ts'))) throw new Error('Fetch upstream first: npm run ide:fetch');
  const ext = path.join(IDE, 'extensions', 'codeatlas');
  fs.rmSync(path.join(ext, 'out'), { recursive: true, force: true });
  run(process.execPath, [path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', path.join(ext, 'tsconfig.json')]);
  log('extension built');
}

build();
