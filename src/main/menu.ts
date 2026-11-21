import { Menu, app, shell, type MenuItemConstructorOptions } from 'electron';

export type MenuAction =
  | 'openRepo' | 'openRecent' | 'reindex' | 'sync' | 'loadIndex' | 'loadProposal' | 'exportMerged' | 'settings'
  | 'toggleTheme' | 'togglePlan' | 'toggleTerminal' | 'toggleFiles' | 'up' | 'fit' | 'help' | 'openWorkspace' | 'linkWorkspace'
  | 'wikiInit' | 'wikiUpdate' | 'wikiVisualize' | 'wikiIntegrations' | 'wikiChat' | 'togglePatterns'
  | 'palette' | 'shortcuts' | 'toggleSide' | 'toggleBottom' | 'toggleRight' | 'resetLayout' | 'toggleAI';

export function buildMenu(send: (action: MenuAction, arg?: string) => void, recent: string[], workspaces: string[]): void {
  const isMac = process.platform === 'darwin';
  const action = (name: MenuAction, arg?: string) => () => send(name, arg);
  const template: MenuItemConstructorOptions[] = [
    ...(isMac ? [{ role: 'appMenu' } as MenuItemConstructorOptions] : []),
    {
      label: 'File',
      submenu: [
        { label: 'Open Repository or Folder…', accelerator: 'CmdOrCtrl+O', registerAccelerator: false, click: action('openRepo') },
        {
          label: 'Open Recent',
          submenu: recent.length ? recent.map((r) => ({ label: r, click: action('openRecent', r) })) : [{ label: 'No recent repositories', enabled: false }],
        },
        { label: 'Re-index', accelerator: 'CmdOrCtrl+R', registerAccelerator: false, click: action('reindex') },
        { label: 'Sync Index', accelerator: 'CmdOrCtrl+Shift+S', registerAccelerator: false, click: action('sync') },
        { type: 'separator' },
        {
          label: 'Open Workspace',
          submenu: workspaces.length ? workspaces.map((w) => ({ label: w, click: action('openWorkspace', w) })) : [{ label: 'No OpenWiki workspaces', enabled: false }],
        },
        { label: 'Link Repositories… (openwiki link)', click: action('linkWorkspace') },
        { type: 'separator' },
        { label: 'Load Index…', registerAccelerator: false, click: action('loadIndex') },
        { label: 'Load Proposal…', accelerator: 'CmdOrCtrl+Alt+O', registerAccelerator: false, click: action('loadProposal') },
        { label: 'Export Merged View (JSON)…', accelerator: 'CmdOrCtrl+E', registerAccelerator: false, click: action('exportMerged') },
        { type: 'separator' },
        { label: 'Settings…', accelerator: 'CmdOrCtrl+,', registerAccelerator: false, click: action('settings') },
        { type: 'separator' },
        isMac ? { role: 'close' } : { role: 'quit' },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'Wiki',
      submenu: [
        { label: 'Generate Wiki (openwiki --init)', click: action('wikiInit') },
        { label: 'Update Wiki (openwiki --update)', click: action('wikiUpdate') },
        { label: 'Ask the Wiki (openwiki chat)', click: action('wikiChat') },
        { label: 'Visualize Wiki', click: action('wikiVisualize') },
        { type: 'separator' },
        { label: 'Link Repositories… (openwiki link)', click: action('linkWorkspace') },
        { label: 'Install Agent Integration…', click: action('wikiIntegrations') },
        { type: 'separator' },
        { label: 'OpenWiki on GitHub', click: () => { void shell.openExternal('https://github.com/langchain-ai/openwiki'); } },
      ],
    },
    {
      label: 'View',
      submenu: [
        { label: 'Toggle Theme', accelerator: 'CmdOrCtrl+Shift+L', registerAccelerator: false, click: action('toggleTheme') },
        { label: 'Command Palette…', accelerator: 'CmdOrCtrl+Shift+P', registerAccelerator: false, click: action('palette') },
        { label: 'Keyboard Shortcuts…', accelerator: 'CmdOrCtrl+Alt+K', registerAccelerator: false, click: action('shortcuts') },
        { type: 'separator' },
        { label: 'Plan Document', accelerator: 'CmdOrCtrl+Alt+P', registerAccelerator: false, click: action('togglePlan') },
        { label: 'Terminal', accelerator: 'CmdOrCtrl+`', registerAccelerator: false, click: action('toggleTerminal') },
        { label: 'Files', accelerator: 'CmdOrCtrl+Shift+E', registerAccelerator: false, click: action('toggleFiles') },
        { label: 'Toggle Side Bar', accelerator: 'CmdOrCtrl+B', registerAccelerator: false, click: action('toggleSide') },
        { label: 'Toggle Bottom Panel', accelerator: 'CmdOrCtrl+J', registerAccelerator: false, click: action('toggleBottom') },
        { label: 'Toggle Right Panel', accelerator: 'CmdOrCtrl+Alt+B', registerAccelerator: false, click: action('toggleRight') },
        { label: 'Reset Layout', click: action('resetLayout') },
        { type: 'separator' },
        { label: 'AI Agent', accelerator: 'CmdOrCtrl+Shift+A', registerAccelerator: false, click: action('toggleAI') },
        { label: 'Patterns (ast-grep)', accelerator: 'CmdOrCtrl+Shift+F', registerAccelerator: false, click: action('togglePatterns') },
        { label: 'Go Up a Level', accelerator: 'Backspace', registerAccelerator: false, click: action('up') },
        { label: 'Fit Graph', accelerator: 'CmdOrCtrl+0', registerAccelerator: false, click: action('fit') },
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
        { label: 'ast-grep Rule Reference', click: () => { void shell.openExternal('https://ast-grep.github.io/reference/rule.html'); } },
        { label: `Code Atlas ${app.getVersion()}`, enabled: false },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
