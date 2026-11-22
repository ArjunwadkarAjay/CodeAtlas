/* Persistent user settings (JSON in Electron's userData directory). */
import * as fs from 'fs';
import * as path from 'path';
import type { AppSettings } from '../shared/ipc.js';

export type { AppSettings };

export const DEFAULTS: AppSettings = {
  rulesDir: '',
  docsRules: 'on',
  showHidden: false,
  docsSync: 'notify',
  docsAddMode: 'auto',
  testCommand: '',
  editorCommand: 'code',
  impactDepth: 3,
  theme: 'light',
  workspaceMode: 'auto',
  autoSync: false,
  aiProvider: '',
  aiModel: '',
  aiBaseUrl: '',
  terminalShell: '',
  recentRepos: [],
  layout: {},
  keybindings: {},
};

export class Settings {
  private readonly file: string;
  private data: AppSettings;

  constructor(dir: string) {
    this.file = path.join(dir, 'settings.json');
    this.data = { ...DEFAULTS };
    try {
      const saved = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Record<string, unknown>;
      for (const k of Object.keys(DEFAULTS)) if (k in saved && typeof saved[k] === typeof (DEFAULTS as unknown as Record<string, unknown>)[k]) (this.data as unknown as Record<string, unknown>)[k] = saved[k];
    } catch { /* first run */ }
  }

  get(): AppSettings { return { ...this.data, recentRepos: [...this.data.recentRepos] }; }

  set(patch: Partial<AppSettings>): AppSettings {
    const allowed = Object.keys(DEFAULTS) as (keyof AppSettings)[];
    for (const k of Object.keys(patch || {}) as (keyof AppSettings)[]) {
      if (allowed.includes(k) && typeof patch[k] === typeof DEFAULTS[k]) (this.data as unknown as Record<string, unknown>)[k] = patch[k];
    }
    this.save();
    return this.get();
  }

  addRecent(repo: string): void {
    this.data.recentRepos = [repo, ...this.data.recentRepos.filter((r) => r !== repo)].slice(0, 10);
    this.save();
  }

  private save(): void {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2));
    } catch { /* read-only profile */ }
  }
}
