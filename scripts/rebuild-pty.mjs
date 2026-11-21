// postinstall: rebuild the optional node-pty native module for Electron so the
// integrated terminal gets a real PTY. Never fails the install — without it the
// app falls back to script(1) (Linux/macOS) or plain pipes (Windows).
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

if (!existsSync('node_modules/node-pty') || process.env.CODEATLAS_SKIP_PTY_REBUILD) process.exit(0);
const r = spawnSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['electron-builder', 'install-app-deps'], { stdio: 'inherit' });
if (r.status !== 0) console.warn('\n[code-atlas] Could not rebuild node-pty for Electron — the terminal will use its fallback backend.\n');
