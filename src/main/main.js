'use strict';
/*
 * Code Atlas — Electron main process.
 */
const path = require('path');
const { app, BrowserWindow, shell } = require('electron');
const { Settings } = require('./settings.js');
const { registerIpc } = require('./ipc.js');
const { buildMenu } = require('./menu.js');

// Allow tests to isolate the profile directory.
if (process.env.CODEATLAS_USER_DATA) app.setPath('userData', process.env.CODEATLAS_USER_DATA);

let win = null;

/** `electron . [repo]` or `--repo <path>` opens a repository on start. */
function repoFromArgv(argv) {
  const i = argv.indexOf('--repo');
  if (i >= 0 && argv[i + 1]) return path.resolve(argv[i + 1]);
  const rest = argv.slice(app.isPackaged ? 1 : 2).filter((a) => !a.startsWith('-'));
  return rest.length ? path.resolve(rest[rest.length - 1]) : null;
}

function createWindow(settings) {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    title: 'Code Atlas',
    backgroundColor: settings.get().theme === 'dark' ? '#15171c' : '#eef0f3',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  win.once('ready-to-show', () => win.show());
  // Never navigate away from the app or open new windows inside it.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  return win;
}

app.whenReady().then(() => {
  const settings = new Settings(app.getPath('userData'));
  const startRepo = repoFromArgv(process.argv);
  const getWin = () => win;
  const send = (action, arg) => win && win.webContents.send('menu:action', { action, arg });
  const refreshMenu = () => buildMenu(send, settings.get().recentRepos);
  registerIpc({ settings, getWin, startRepo, refreshMenu });
  refreshMenu();
  createWindow(settings);
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(settings); });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
