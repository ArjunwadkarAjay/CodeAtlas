/*
 * Electron adapter for the core service: serves every channel of
 * src/core/service.ts over ipcMain to the one window, sends events to it, and
 * gives the service Electron's dialogs, paths and shell.
 */
import { ipcMain, dialog, app, shell, type BrowserWindow } from 'electron';
import { createCore, type CoreService } from '../core/service.js';
import type { Secrets } from './secrets.js';
import type { Settings } from './settings.js';

/** Everything the IPC layer needs from the app. */
export interface IpcContext {
  settings: Settings;
  secrets: Secrets;
  getWin: () => BrowserWindow | null;
  startRepo: string | null;
  refreshMenu: () => void;
}

/** Register every core channel as an IPC handler for the window; stops sessions and terminals on quit. */
export function registerIpc({ settings, secrets, getWin, startRepo, refreshMenu }: IpcContext): CoreService {
  const core = createCore({
    settings, secrets, startRepo,
    userDataDir: app.getPath('userData'),
    version: app.getVersion(),
    packaged: app.isPackaged,
    emit: (ch, payload) => { const w = getWin(); if (w && !w.isDestroyed()) w.webContents.send(ch, payload); },
    showOpenDialog: async (o) => { const w = getWin(); return w ? dialog.showOpenDialog(w, o) : { canceled: true, filePaths: [] }; },
    showSaveDialog: async (o) => { const w = getWin(); return w ? dialog.showSaveDialog(w, { title: o.title, defaultPath: o.defaultPath, filters: o.filters }) : { canceled: true }; },
    openPath: (abs) => shell.openPath(abs),
    changed: refreshMenu,
  });
  for (const ch of core.channels()) ipcMain.handle(ch, (_e, ...args: unknown[]) => core.invoke(ch, ...args));
  app.on('before-quit', () => core.dispose());
  return core;
}
