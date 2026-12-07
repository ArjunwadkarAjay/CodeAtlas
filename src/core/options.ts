/*
 * Index and rule options from the user's settings, shared by every host (the
 * Electron app, the Code OSS extension, the server), so they all sync the same
 * stored index with the same options and never rebuild each other's.
 */
import * as path from 'path';
import type { AppSettings } from '../shared/ipc.js';
import type { DocsMode } from '../main/rules.js';

/** What the user chose to see (Settings ▸ Indexing): dotfiles, git-ignored and other-ignored files. */
export interface Visibility { showHidden: boolean; hideGitIgnored: boolean; hideOtherIgnored: boolean; ignoreFiles: string[] }

/** The rule and indexing options a sync uses. */
export interface SyncSettingsOptions extends Visibility {
  docs: DocsMode;
  packDirs?: string[];
  rulesDirs?: string[];
  indexIgnore: string[];
  coverageFile?: string;
  sarifFiles?: string;
}

/** Visibility options from settings. */
export function visibility(s: Partial<AppSettings>): Visibility {
  return { showHidden: !s.hideDotfiles, hideGitIgnored: !!s.hideGitIgnored, hideOtherIgnored: !!s.hideOtherIgnored, ignoreFiles: String(s.otherIgnoreFiles || '').split(/[\s,]+/).filter(Boolean) };
}

/** The rule and indexing options from settings: docs mode, visibility, index-ignore patterns, extra rule folders, the coverage and SARIF reports. */
export function syncOptions(s: Partial<AppSettings>): SyncSettingsOptions {
  const d = s.rulesDir;
  return {
    docs: (s.docsRules || 'on') as DocsMode,
    ...visibility(s),
    coverageFile: String(s.coverageFile || '').trim() || undefined,
    sarifFiles: String(s.sarifFiles || '').trim() || undefined,
    indexIgnore: String(s.indexIgnore == null ? '' : s.indexIgnore).split(/\s*,\s*|\n/).map((x) => x.trim()).filter(Boolean),
    ...(d ? { packDirs: [path.join(d, 'languages')], rulesDirs: [d] } : {}),
  };
}
