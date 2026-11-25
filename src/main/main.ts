/*
 * Code Atlas — Electron main process.
 */
import * as path from 'path';
import * as fs from 'fs';
import { app, dialog, BrowserWindow, nativeImage, safeStorage, shell } from 'electron';
import { Settings } from './settings.js';
import { registerIpc } from './ipc.js';
import { buildMenu, type MenuAction } from './menu.js';
import * as workspaces from './workspaces.js';
import { Secrets } from './secrets.js';
import { PRELOAD, RENDERER_HTML } from './paths.js';

const APP_ICON = path.join(path.dirname(RENDERER_HTML), 'assets', 'icon.png');
import { EVENTS } from '../shared/ipc.js';

// Name the app before anything reads it. In development Electron is called "Electron"; keep the
// profile folder it already uses so settings and layout survive the rename.
const devUserData = app.getPath('userData');
app.setName('Code Atlas');
if (!app.isPackaged) app.setPath('userData', devUserData);
if (process.platform === 'win32') app.setAppUserModelId('dev.codeatlas.app');
app.setAboutPanelOptions({ applicationName: 'Code Atlas', applicationVersion: app.getVersion() });

// Allow tests to isolate the profile directory.
if (process.env.CODEATLAS_USER_DATA) app.setPath('userData', process.env.CODEATLAS_USER_DATA);

let win: BrowserWindow | null = null;

/** `electron . [repo]` or `--repo <path>` opens a repository on start. */
function repoFromArgv(argv: string[]): string | null {
  const i = argv.indexOf('--repo');
  if (i >= 0 && argv[i + 1]) return path.resolve(argv[i + 1]);
  // Positional folders, minus the app's own directory (dev: `electron <app>`; test runners add flags before it).
  const rest = argv.slice(1).filter((a) => !a.startsWith('-') && a !== '.' && path.resolve(a) !== path.resolve(app.getAppPath()) && path.resolve(a) !== process.execPath);
  return rest.length ? path.resolve(rest[rest.length - 1]) : null;
}

/** Create the main window with the saved size, theme and icon, and load the renderer. Asks before an unload that would discard unsaved editor files. */
function createWindow(settings: Settings): BrowserWindow {
  win = new BrowserWindow({
    ...(fs.existsSync(APP_ICON) ? { icon: APP_ICON } : {}),
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    title: 'Code Atlas',
    backgroundColor: settings.get().theme === 'dark' ? '#15171c' : '#eef0f3',
    show: false,
    webPreferences: {
      preload: PRELOAD,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  win.once('ready-to-show', () => win && win.show());
  // Never navigate away from the app or open new windows inside it.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  // The renderer blocks unload while the editor has unsaved files; ask before throwing them away.
  win.webContents.on('will-prevent-unload', (e) => {
    const choice = dialog.showMessageBoxSync(win!, { type: 'warning', buttons: ['Keep editing', 'Discard changes'], defaultId: 0, cancelId: 0,
      message: 'Some files have unsaved changes.', detail: 'Save them with Mod+S (or File ▸ Save All) before closing, or discard the changes.' });
    if (choice === 1) e.preventDefault(); // preventDefault on this event lets the unload go ahead
  });
  void win.loadFile(RENDERER_HTML);
  win.on('closed', () => { win = null; });
  return win;
}

void app.whenReady().then(() => {
  // macOS dock icon during development (packaged builds use build/icon.png).
  if (process.platform === 'darwin' && app.dock && fs.existsSync(APP_ICON)) app.dock.setIcon(nativeImage.createFromPath(APP_ICON));
  const settings = new Settings(app.getPath('userData'));
  const startRepo = repoFromArgv(process.argv);
  const send = (action: MenuAction, arg?: string) => { if (win) win.webContents.send(EVENTS.menu, { action, arg }); };
  // Linux without a keyring falls back to 'basic_text' (obfuscation, not encryption): treat as unavailable.
  const strong = () => safeStorage.isEncryptionAvailable() && !(process.platform === 'linux' && safeStorage.getSelectedStorageBackend && safeStorage.getSelectedStorageBackend() === 'basic_text');
  const secrets = new Secrets(app.getPath('userData'), {
    isEncryptionAvailable: strong,
    encryptString: (v) => safeStorage.encryptString(v),
    decryptString: (b) => safeStorage.decryptString(b),
  });
  const refreshMenu = () => buildMenu(send, settings.get().recentRepos, workspaces.list().map((w) => w.name));
  registerIpc({ settings, secrets, getWin: () => win, startRepo, refreshMenu });
  refreshMenu();
  createWindow(settings);
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(settings); });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
