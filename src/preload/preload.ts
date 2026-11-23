/*
 * The only bridge between the sandboxed renderer and Node. Every call maps
 * to one allow-listed IPC channel; nothing else from Node is exposed.
 * (Sandboxed preloads cannot require local modules, so channel names are
 * inlined here and type-checked against the shared contract.)
 */
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { AtlasApi, CHANNELS, EVENTS } from '../shared/ipc.js';

const C: typeof CHANNELS = {
  getState: 'app:getState',
  setSettings: 'settings:set',
  chooseRepo: 'repo:choose',
  chooseFolders: 'repo:chooseFolders',
  indexRepo: 'repo:index',
  loadCachedIndex: 'repo:cached',
  openIndexFile: 'index:open',
  openProposalFiles: 'proposal:open',
  saveJSON: 'file:saveJSON',
  readSource: 'source:read',
  planTests: 'tests:plan',
  runTests: 'tests:run',
  cancelTests: 'tests:cancel',
  openInEditor: 'editor:open',
  listWorkspaces: 'workspace:list',
  openWorkspace: 'workspace:open',
  setAiToken: 'secrets:aiToken',
  openwikiStatus: 'openwiki:status',
  wikiRun: 'openwiki:run',
  wikiWorkspace: 'openwiki:workspace',
  wikiLink: 'openwiki:link',
  wikiUnlink: 'openwiki:unlink',
  wikiCandidates: 'openwiki:candidates',
  wikiPages: 'openwiki:pages',
  aiStart: 'ai:start',
  aiPrompt: 'ai:prompt',
  aiAbort: 'ai:abort',
  aiStop: 'ai:stop',
  aiChanges: 'ai:changes',
  aiEngines: 'ai:engines',
  docsCheck: 'docs:check',
  designConfigSave: 'design:configSave',
  queryAsk: 'query:ask',
  queryExplain: 'query:explain',
  ruleSave: 'rule:save',
  aiRevert: 'ai:revert',
  aiLinksSave: 'ai:linksSave',
  aiLinksGet: 'ai:linksGet',
  listDir: 'fs:list',
  termCreate: 'term:create',
  termWrite: 'term:write',
  termResize: 'term:resize',
  termKill: 'term:kill',
  patternSearch: 'pattern:search',
  patternTest: 'pattern:test',
  syntaxTree: 'pattern:tree',
  languages: 'pattern:languages',
};
const E: typeof EVENTS = { progress: 'index:progress', testEvent: 'tests:event', menu: 'menu:action', indexUpdated: 'index:updated', termData: 'term:data', termExit: 'term:exit', aiEvent: 'ai:event' };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const invoke = (ch: string) => (...args: unknown[]): Promise<any> => ipcRenderer.invoke(ch, ...args);
/** Build a subscribe function for one event channel that returns its unsubscribe. */
const subscribe = <T>(ch: string) => (cb: (payload: T) => void) => {
  const fn = (_e: IpcRendererEvent, payload: T) => cb(payload);
  ipcRenderer.on(ch, fn);
  return () => { ipcRenderer.removeListener(ch, fn); };
};

const api: AtlasApi = {
  getState: invoke(C.getState),
  setSettings: invoke(C.setSettings),
  chooseRepo: invoke(C.chooseRepo),
  chooseFolders: invoke(C.chooseFolders),
  indexRepo: invoke(C.indexRepo),
  loadCachedIndex: invoke(C.loadCachedIndex),
  openIndexFile: invoke(C.openIndexFile),
  openProposalFiles: invoke(C.openProposalFiles),
  saveJSON: invoke(C.saveJSON),
  readSource: invoke(C.readSource),
  planTests: invoke(C.planTests),
  runTests: invoke(C.runTests),
  cancelTests: invoke(C.cancelTests),
  openInEditor: invoke(C.openInEditor),
  listWorkspaces: invoke(C.listWorkspaces),
  openWorkspace: invoke(C.openWorkspace),
  setAiToken: invoke(C.setAiToken),
  openwikiStatus: invoke(C.openwikiStatus),
  wikiRun: invoke(C.wikiRun),
  wikiWorkspace: invoke(C.wikiWorkspace),
  wikiLink: invoke(C.wikiLink),
  wikiUnlink: invoke(C.wikiUnlink),
  wikiCandidates: invoke(C.wikiCandidates),
  wikiPages: invoke(C.wikiPages),
  aiStart: invoke(C.aiStart),
  aiPrompt: invoke(C.aiPrompt),
  aiAbort: invoke(C.aiAbort),
  aiStop: invoke(C.aiStop),
  aiChanges: invoke(C.aiChanges),
  aiEngines: invoke(C.aiEngines),
  docsCheck: invoke(C.docsCheck),
  designConfigSave: invoke(C.designConfigSave),
  queryAsk: invoke(C.queryAsk),
  queryExplain: invoke(C.queryExplain),
  ruleSave: invoke(C.ruleSave),
  aiRevert: invoke(C.aiRevert),
  aiLinksSave: invoke(C.aiLinksSave),
  aiLinksGet: invoke(C.aiLinksGet),
  listDir: invoke(C.listDir),
  termCreate: invoke(C.termCreate),
  termWrite: invoke(C.termWrite),
  termResize: invoke(C.termResize),
  termKill: invoke(C.termKill),
  patternSearch: invoke(C.patternSearch),
  patternTest: invoke(C.patternTest),
  syntaxTree: invoke(C.syntaxTree),
  languages: invoke(C.languages),
  onTermData: subscribe(E.termData),
  onTermExit: subscribe(E.termExit),
  onAiEvent: subscribe(E.aiEvent),
  onProgress: subscribe(E.progress),
  onTestEvent: subscribe(E.testEvent),
  onMenu: subscribe(E.menu),
  onIndexUpdated: subscribe(E.indexUpdated),
};

contextBridge.exposeInMainWorld('atlas', api);
