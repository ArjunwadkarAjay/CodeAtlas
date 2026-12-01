// postinstall: make the optional node-pty module usable for the integrated terminal.
// node-pty >= 1.1 is N-API: macOS / Windows ship prebuilt binaries and Linux builds
// one during install; the same binary loads in Electron, so no Electron rebuild is
// needed when a binary exists. Never fails the install — without node-pty the app
// falls back to a python3 pty bridge, script(1) (Linux) or plain pipes.
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const dir = 'node_modules/node-pty';
if (!existsSync(dir) || process.env.CODEATLAS_SKIP_PTY_REBUILD) process.exit(0);

// npm may drop the exec bit of the prebuilt macOS helper ("posix_spawnp failed").
const helper = join(dir, 'prebuilds', `${process.platform}-${process.arch}`, 'spawn-helper');
try { if (existsSync(helper)) chmodSync(helper, 0o755); } catch { /* read-only */ }

const binary = [join(dir, 'build', 'Release', 'pty.node'), join(dir, 'prebuilds', `${process.platform}-${process.arch}`, 'pty.node')].some((f) => existsSync(f));
if (binary) process.exit(0);

const r = spawnSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['electron-builder', 'install-app-deps'], { stdio: 'inherit' });
if (r.status !== 0) console.warn('\n[code-atlas] node-pty has no binary for this platform — the terminal will use its fallback backend (python3 pty / script / pipes).\n');
