'use strict';
/*
 * The only bridge between the sandboxed renderer and Node. Every call maps
 * to one allow-listed IPC channel; nothing else from Node is exposed.
 */
const { contextBridge, ipcRenderer } = require('electron');

const invoke = (ch) => (...args) => ipcRenderer.invoke(ch, ...args);
const subscribe = (ch) => (cb) => {
  const fn = (_e, payload) => cb(payload);
  ipcRenderer.on(ch, fn);
  return () => ipcRenderer.removeListener(ch, fn);
};

contextBridge.exposeInMainWorld('atlas', {
  getState: invoke('app:getState'),
  setSettings: invoke('settings:set'),
  chooseRepo: invoke('repo:choose'),
  indexRepo: invoke('repo:index'),
  loadCachedIndex: invoke('repo:cached'),
  openIndexFile: invoke('index:open'),
  openProposalFiles: invoke('proposal:open'),
  saveJSON: invoke('file:saveJSON'),
  readSource: invoke('source:read'),
  astImpact: invoke('impact:astIndex'),
  planTests: invoke('tests:plan'),
  runTests: invoke('tests:run'),
  cancelTests: invoke('tests:cancel'),
  openInEditor: invoke('editor:open'),
  onProgress: subscribe('index:progress'),
  onTestEvent: subscribe('tests:event'),
  onMenu: subscribe('menu:action'),
});
