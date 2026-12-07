/*
 * Run Code Atlas in the browser: start the Code OSS server (server-web) from the
 * prepared checkout. Remote use: run this on the remote machine with --host and
 * open the printed URL; the connection token is read from a file, never argv.
 *
 * Usage: node ide/scripts/web.mjs [--host 127.0.0.1] [--port 8080] [--folder <repo>] [--token-file <file>] [--no-token] [-- <server args>]
 *   arguments after "--" go to the server unchanged (e.g. --disable-workspace-trust)
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { UP, log, toolEnv } from './lib.mjs';

/**
 * Upstream's test extensions: in the checkout and loaded in development (never
 * in a build); vscode-api-tests registers a default chat participant, so the
 * server starts with them disabled.
 */
export const TEST_EXTENSIONS = ['vscode.vscode-api-tests', 'vscode.vscode-colorize-tests', 'vscode.vscode-colorize-perf-tests', 'vscode.vscode-test-resolver'];

/** The value after a flag, or a default. */
const opt = (name, def) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : def; };

/** Start the server and pass its output through. */
function serve() {
  const host = opt('--host', '127.0.0.1');
  const port = opt('--port', '8080');
  const folder = opt('--folder', process.cwd());
  const args = ['--host', host, '--port', port, '--accept-server-license-terms', '--default-folder', path.resolve(folder)];
  for (const id of TEST_EXTENSIONS) args.push('--disable-extension', id);
  const dataDir = opt('--server-data-dir', '');
  if (dataDir) args.push('--server-data-dir', dataDir);
  if (process.argv.includes('--no-token')) args.push('--without-connection-token');
  else {
    let file = opt('--token-file', '');
    if (!file) {
      file = path.join(os.homedir(), '.codeatlas', 'web-token');
      if (!fs.existsSync(file)) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, crypto.randomBytes(24).toString('hex'), { mode: 0o600 }); }
    }
    args.push('--connection-token-file', file);
    log(`connection token in ${file} (open http://${host}:${port}/?tkn=<token>, or let the server set its cookie)`);
  }
  const extra = process.argv.indexOf('--');
  if (extra > 0) args.push(...process.argv.slice(extra + 1));
  const env = toolEnv({ VSCODE_SKIP_PRELAUNCH: '1' });
  const child = spawn(path.join(UP, 'scripts', process.platform === 'win32' ? 'code-server.bat' : 'code-server.sh'), args, { cwd: UP, env, stdio: 'inherit' });
  child.on('exit', (code) => process.exit(code ?? 0));
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));
}

serve();
