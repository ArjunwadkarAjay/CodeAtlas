/* Persistent user settings (JSON in Electron's userData directory). */
import * as fs from 'fs';
import * as path from 'path';
import type { AppSettings } from '../shared/ipc.js';
import { DEFAULT_INDEX_IGNORE } from './indexer/tree.js';
import { DEFAULT_APPEARANCE, normalizeAppearance } from '../shared/theme.js';

export type { AppSettings };

export const DEFAULTS: AppSettings = {
  rulesDir: '',
  docsRules: 'auto',
  hideDotfiles: false,
  hideGitIgnored: false,
  hideOtherIgnored: false,
  otherIgnoreFiles: '.ignore, .dockerignore',
  indexIgnore: DEFAULT_INDEX_IGNORE.join(', '),
  coverageFile: '',
  graphDepth: 1,
  graphLinkBudget: 150,
  viewScope: 'level',
  setupSeen: [],
  setupPrompt: true,
  sarifFiles: '',
  docsSync: 'notify',
  docsAddMode: 'auto',
  wikiBrief: 'behaviour',
  wikiSync: 'notify',
  aiContextAuto: true,
  proposalFlow: 'plan-first',
  flowOnChat: true,
  standardsAfterAi: 'ask',
  proposalCheck: 'verify',
  testCommand: '',
  editorCommand: 'code',
  impactDepth: 3,
  mcpMode: 'plan',
  theme: 'light',
  appearance: { ...DEFAULT_APPEARANCE },
  workspaceMode: 'auto',
  autoSync: false,
  aiEngine: 'pi',
  aiProvider: '',
  aiModel: '',
  aiBaseUrl: '',
  terminalShell: '',
  recentRepos: [],
  layout: {},
  keybindings: {},
};

/** Persistent app settings stored as JSON in the user data folder. `appearance` is normalised on load (the old `theme` is migrated) and merged on set. */
export class Settings {
  private readonly file: string;
  private data: AppSettings;

  /** Load the settings file of a folder (defaults for what is missing or invalid). */
  constructor(dir: string) {
    this.file = path.join(dir, 'settings.json');
    this.data = { ...DEFAULTS };
    try {
      const saved = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Record<string, unknown>;
      for (const k of Object.keys(DEFAULTS)) if (k in saved && typeof saved[k] === typeof (DEFAULTS as unknown as Record<string, unknown>)[k]) (this.data as unknown as Record<string, unknown>)[k] = saved[k];
      // a theme chosen before Appearance existed is kept
      this.data.appearance = normalizeAppearance(saved.appearance, saved.appearance ? undefined : (saved.theme as string | undefined));
    } catch { /* first run */ }
  }

  /** A copy of the current settings. Includes a copy of the appearance. */
  get(): AppSettings { return { ...this.data, appearance: { ...this.data.appearance }, recentRepos: [...this.data.recentRepos] }; }

  /** Merge a patch into the settings, persist it and return the result. A partial `appearance` is merged into the current one. */
  set(patch: Partial<AppSettings>): AppSettings {
    const allowed = Object.keys(DEFAULTS) as (keyof AppSettings)[];
    const prev = this.data.appearance;
    for (const k of Object.keys(patch || {}) as (keyof AppSettings)[]) {
      if (allowed.includes(k) && typeof patch[k] === typeof DEFAULTS[k]) (this.data as unknown as Record<string, unknown>)[k] = patch[k];
    }
    if (patch && 'appearance' in patch) this.data.appearance = normalizeAppearance({ ...prev, ...(patch.appearance as object) });
    this.save();
    return this.get();
  }

  /** Remember a repository as recently opened. */
  addRecent(repo: string): void {
    this.data.recentRepos = [repo, ...this.data.recentRepos.filter((r) => r !== repo)].slice(0, 10);
    this.save();
  }

  /** Write the settings file. */
  private save(): void {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2));
    } catch { /* read-only profile */ }
  }
}
