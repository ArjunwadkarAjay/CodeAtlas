import { Menu, app, shell, type MenuItemConstructorOptions } from 'electron';

export type MenuAction =
  | 'openRepo' | 'openRecent' | 'reindex' | 'sync' | 'loadIndex' | 'loadProposal' | 'exportMerged' | 'settings'
  | 'toggleTheme' | 'togglePlan' | 'toggleTerminal' | 'toggleFiles' | 'up' | 'fit' | 'help' | 'openWorkspace' | 'linkWorkspace';

export function buildMenu(send: (action: MenuAction, arg?: string) => void, recent: string[], workspaces: string[]): void {
  const isMac = process.platform === 'darwin';
  const action = (name: MenuAction, arg?: string) => () => send(name, arg);
  const template: MenuItemConstructorOptions[] = [
    ...(isMac ? [{ role: 'appMenu' } as MenuItemConstructorOptions] : []),
    {
      label: 'File',
      submenu: [
        { label: 'Open Repository or Folder…', accelerator: 'CmdOrCtrl+O', click: action('openRepo') },
        {
          label: 'Open Recent',
          submenu: recent.length ? recent.map((r) => ({ label: r, click: action('openRecent', r) })) : [{ label: 'No recent repositories', enabled: false }],
        },
        { label: 'Re-index', accelerator: 'CmdOrCtrl+R', click: action('reindex') },
        { label: 'Sync Index + Wiki', accelerator: 'CmdOrCtrl+Shift+S', click: action('sync') },
        { type: 'separator' },
        {
          label: 'Open Workspace',
          submenu: workspaces.length ? workspaces.map((w) => ({ label: w, click: action('openWorkspace', w) })) : [{ label: 'No linked workspaces', enabled: false }],
        },
        { label: 'Link Folders into Workspace…', click: action('linkWorkspace') },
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
        { label: 'Terminal', accelerator: 'CmdOrCtrl+`', registerAccelerator: false, click: action('toggleTerminal') },
        { label: 'Files', accelerator: 'CmdOrCtrl+Shift+E', registerAccelerator: false, click: action('toggleFiles') },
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
        { label: 'ast-index on GitHub', click: () => { void shell.openExternal('https://github.com/defendend/Claude-ast-index-search'); } },
        { label: `Code Atlas ${app.getVersion()}`, enabled: false },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
