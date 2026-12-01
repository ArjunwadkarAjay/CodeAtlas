// `npm start`: run the app with Electron — on macOS from the branded copy (see brand-electron.mjs)
// so the Dock and Cmd+Tab say "Code Atlas". Extra arguments (a repository path) are passed on.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureBrandedApp } from './brand-electron.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
let bin = null;
try { bin = ensureBrandedApp(); } catch (e) { console.warn('[code-atlas] using plain Electron:', e.message); }
if (!bin) bin = createRequire(import.meta.url)('electron'); // path of the stock binary
const child = spawn(bin, ['.', ...process.argv.slice(2)], { cwd: root, stdio: 'inherit' });
child.on('exit', (code, signal) => process.exit(signal ? 1 : code ?? 0));
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));
