'use strict';
const { Menu, app, shell } = require('electron');

function buildMenu(send, recent) {
  const isMac = process.platform === 'darwin';
  const action = (name, arg) => () => send(name, arg);
  const template = [
    ...(isMac ? [{ role: 'appMenu' }] : []),
    {
      label: 'File',
      submenu: [
        { label: 'Open Repository…', accelerator: 'CmdOrCtrl+O', click: action('openRepo') },
        {
          label: 'Open Recent',
          submenu: recent.length ? recent.map((r) => ({ label: r, click: action('openRecent', r) })) : [{ label: 'No recent repositories', enabled: false }],
        },
        { label: 'Re-index', accelerator: 'CmdOrCtrl+R', click: action('reindex') },
        { type: 'separator' },
        { label: 'Load Index…', accelerator: 'CmdOrCtrl+Shift+I', click: action('loadIndex') },
        { label: 'Load Proposal…', accelerator: 'CmdOrCtrl+P', click: action('loadProposal') },
        { label: 'Export Merged View (JSON)…', accelerator: 'CmdOrCtrl+E', click: action('exportMerged') },
        { type: 'separator' },
        { label: 'Settings…', accelerator: 'CmdOrCtrl+,', click: action('settings') },
        { type: 'separator' },
        isMac ? { role: 'close' } : { role: 'quit' },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { label: 'Toggle Theme', accelerator: 'CmdOrCtrl+Shift+L', click: action('toggleTheme') },
        { label: 'Plan Document', accelerator: 'CmdOrCtrl+Shift+P', click: action('togglePlan') },
        { label: 'Go Up a Level', accelerator: 'Backspace', registerAccelerator: false, click: action('up') },
        { label: 'Fit Graph', accelerator: 'CmdOrCtrl+0', click: action('fit') },
        { type: 'separator' },
        { role: 'reload', accelerator: 'CmdOrCtrl+Shift+R' },
        { role: 'toggleDevTools' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: 'Help',
      submenu: [
        { label: 'Proposal Format', click: action('help', 'proposal') },
        { label: 'ast-index on GitHub', click: () => shell.openExternal('https://github.com/defendend/Claude-ast-index-search') },
        { label: `Code Atlas ${app.getVersion()}`, enabled: false },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

module.exports = { buildMenu };
