/*
 * Code Atlas renderer — the file editor: one Monaco editor, loaded on first use, with one model
 * per opened file. Edits stay in the model until saved (dirty files are tracked; Mod+S saves
 * through the save hook). A diff editor compares two texts (conflicts, git changes).
 *
 * Monaco (MIT) is vendored as its AMD build (`vendor/monaco/vs`, copied by scripts/copy-assets.mjs)
 * and loaded lazily, so startup stays fast. Highlighted lines (from the Inspector, findings and
 * search matches) are decorations; the colours follow the app theme.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { css } from './util.js';

let loading: Promise<any> | null = null;
let editor: any = null;
let decorations: any = null;
let diffEditor: any = null;
/** The open diff is inline (not side by side). */
let diffInline = false;
/** Open files: Monaco model, the version that was last saved / loaded, and the hash of the file on disk. */
const files = new Map<string, { model: any; savedVersion: number; hash: string }>();
let currentRel = '';
let readOnly = false;
const changeHooks: (() => void)[] = [];
/** Called with the current file on Mod+S inside the editor (set by the dock). */
export const hooks: { save: (rel: string) => void; saveAll: () => void } = { save: () => undefined, saveAll: () => undefined };
/** Called when a file's dirty state changes. */
export function onChange(fn: () => void): void { changeHooks.push(fn); }
/** Tell listeners that a file's unsaved state may have changed. */
const fire = () => { for (const f of changeHooks) f(); };

const BASE = 'vendor/monaco';

/** Load Monaco once (AMD loader, then the editor bundle). */
function load(): Promise<any> {
  if (loading) return loading;
  loading = new Promise((resolve, reject) => {
    const w = window as any;
    w.MonacoEnvironment = { getWorkerUrl: () => new URL(`${BASE}/worker.js`, document.baseURI).href };
    const s = document.createElement('script');
    s.src = `${BASE}/vs/loader.js`;
    s.onerror = () => { loading = null; reject(new Error('The code viewer could not be loaded.')); };
    s.onload = () => {
      w.require.config({ paths: { vs: `${BASE}/vs` } });
      w.require(['vs/editor/editor.main'], () => {
        const m = w.monaco;
        try {
          // A viewer, not an IDE: no semantic checks or squiggles.
          const ts = { noSemanticValidation: true, noSyntaxValidation: true, noSuggestionDiagnostics: true };
          m.languages.typescript.typescriptDefaults.setDiagnosticsOptions(ts);
          m.languages.typescript.javascriptDefaults.setDiagnosticsOptions(ts);
          m.languages.json.jsonDefaults.setDiagnosticsOptions({ validate: false });
        } catch { /* language services are optional */ }
        resolve(m);
      }, (e: Error) => { loading = null; reject(e); });
    };
    document.head.appendChild(s);
  });
  return loading;
}

/** Define the Monaco theme from the app's CSS variables and apply it (neutral syntax colours, no purple). */
function applyTheme(m: any): void {
  const dark = document.documentElement.dataset.theme === 'dark';
  const hex = (v: string, fallback: string) => { const c = css(v); return /^#[0-9a-f]{6}$/i.test(c) ? c : fallback; };
  const bg = hex('--code-bg', dark ? '#12151a' : '#e9ecf1');
  const rule = (token: string, v: string, fb: string, style = '') => ({ token, foreground: hex(v, fb).slice(1), ...(style ? { fontStyle: style } : {}) });
  const name = dark ? 'ca-dark' : 'ca-light';
  m.editor.defineTheme(name, {
    base: dark ? 'vs-dark' : 'vs', inherit: true,
    rules: [
      rule('keyword', '--hl-kw', '#cf222e'), rule('keyword.json', '--hl-attr', '#0e7490'), rule('string', '--hl-str', '#2f7d32'), rule('string.escape', '--hl-num', '#b45309'),
      rule('regexp', '--hl-str', '#2f7d32'), rule('number', '--hl-num', '#b45309'), rule('comment', '--hl-com', '#8a919c', 'italic'),
      rule('type', '--hl-type', '#c2410c'), rule('type.identifier', '--hl-type', '#c2410c'), rule('predefined', '--hl-fn', '#0550ae'),
      rule('tag', '--hl-attr', '#0e7490'), rule('attribute.name', '--hl-attr', '#0e7490'), rule('metatag', '--hl-kw', '#cf222e'),
    ],
    colors: {
      'editor.background': bg,
      'editor.foreground': hex('--text', dark ? '#d8dde6' : '#1f2430'),
      'editorLineNumber.foreground': hex('--faint', '#8a919c'),
      'editorGutter.background': bg,
      'editor.selectionBackground': dark ? '#2c3e5c99' : '#cfe0fb99',
      'editorIndentGuide.background1': dark ? '#ffffff14' : '#00000014',
    },
  });
  m.editor.setTheme(name);
}

/** Re-apply the theme (after the app theme changed). */
export function retheme(): void { if (editor) applyTheme((window as any).monaco); }

/**
 * Show `text` (the file `rel`) in the editor, highlighting and scrolling to lines from–to.
 * The language comes from the file name. An already open file keeps its unsaved edits; `opts.hash` is the file's hash on disk
 * (used by Save's conflict check) and `opts.readOnly` makes the buffer read-only.
 */
export async function show(host: HTMLElement, text: string, rel: string, from?: number, to?: number, opts?: { hash?: string; readOnly?: boolean }): Promise<void> {
  const m = await load();
  if (!editor) {
    editor = m.editor.create(host, {
      readOnly: true, automaticLayout: true, minimap: { enabled: false }, scrollBeyondLastLine: false,
      renderLineHighlight: 'line', contextmenu: true, links: false, occurrencesHighlight: 'singleFile', selectionHighlight: true,
      fontFamily: css('--mono') || 'monospace', fontSize: 12, lineHeight: 18, padding: { top: 6, bottom: 6 },
      folding: true, stickyScroll: { enabled: true }, smoothScrolling: true, guides: { indentation: true }, renderWhitespace: 'selection',
      lineNumbersMinChars: 4, glyphMargin: false, quickSuggestions: false, hover: { enabled: false }, tabSize: 2, detectIndentation: true,
    });
    applyTheme(m);
    editor.addCommand(m.KeyMod.CtrlCmd | m.KeyCode.KeyS, () => hooks.save(currentRel));
    editor.addCommand(m.KeyMod.CtrlCmd | m.KeyMod.Alt | m.KeyCode.KeyS, () => hooks.saveAll());
  }
  let f = files.get(rel);
  if (f && f.model.isDisposed()) { files.delete(rel); f = undefined; }
  if (!f) {
    const model = m.editor.createModel(text, undefined, m.Uri.file('/' + rel));
    f = { model, savedVersion: model.getAlternativeVersionId(), hash: opts && opts.hash || '' };
    files.set(rel, f);
    model.onDidChangeContent(() => fire());
  } else if (!isDirty(rel) && f.model.getValue() !== text) {
    // Clean buffer, file changed on disk: show the new content.
    f.model.setValue(text);
    f.savedVersion = f.model.getAlternativeVersionId();
    if (opts && opts.hash) f.hash = opts.hash;
  } else if (!isDirty(rel) && opts && opts.hash) f.hash = opts.hash;
  currentRel = rel;
  editor.setModel(f.model);
  readOnly = !!(opts && opts.readOnly);
  editor.updateOptions({ readOnly });
  decorations = editor.createDecorationsCollection(from ? [{
    range: new m.Range(from, 1, to || from, 1),
    options: { isWholeLine: true, className: 'ca-hl-line', linesDecorationsClassName: 'ca-hl-gutter' },
  }] : []);
  if (!from) editor.setScrollTop(0);
  editor.layout();
  if (from) {
    // The pane may have just been shown (zero height): reveal again once it has its size.
    const reveal = () => { editor.layout(); editor.revealLineNearTop(Math.max(1, from - 3)); };
    reveal();
    requestAnimationFrame(reveal);
    setTimeout(reveal, 150);
  }
  fire();
}

/** Has the open file `rel` unsaved edits? */
export function isDirty(rel: string): boolean {
  const f = files.get(rel);
  return !!f && !f.model.isDisposed() && f.model.getAlternativeVersionId() !== f.savedVersion;
}
/** Files with unsaved edits. */
export const dirtyFiles = (): string[] => [...files.keys()].filter(isDirty);
/** The editor text of an open file (null when it is not open). */
export function textOf(rel: string): string | null { const f = files.get(rel); return f ? f.model.getValue() : null; }
/** Hash of the file on disk when it was opened or last saved. */
export function hashOf(rel: string): string { const f = files.get(rel); return f ? f.hash : ''; }
/** Mark a file saved (its buffer now equals the disk, with this hash). */
export function markSaved(rel: string, hash: string): void {
  const f = files.get(rel);
  if (!f) return;
  f.savedVersion = f.model.getAlternativeVersionId();
  f.hash = hash;
  fire();
}
/** Replace a file's buffer with the disk text (discarding edits). */
export function revert(rel: string, text: string, hash: string): void {
  const f = files.get(rel);
  if (!f) return;
  f.model.setValue(text);
  f.savedVersion = f.model.getAlternativeVersionId();
  f.hash = hash;
  fire();
}
/** Forget a file (closing it). */
export function close(rel: string): void { const f = files.get(rel); if (f) { if (editor && editor.getModel() === f.model) editor.setModel(null); f.model.dispose(); files.delete(rel); fire(); } }
/** The file shown in the editor. */
export const currentPath = () => currentRel;
/** Is the editor read-only for the current file? */
export const isReadOnly = () => readOnly;
/** Make the current file read-only or editable. */
export function setReadOnly(v: boolean): void { readOnly = v; if (editor) editor.updateOptions({ readOnly: v }); }
/** Focus the editor. */
export function focus(): void { if (editor) editor.focus(); }

/** Show a side-by-side (or inline) diff of two texts in `host`, side by side even when narrow, lines wrapped; `rel` picks the language. */
export async function showDiff(host: HTMLElement, left: string, right: string, rel: string, opts?: { inline?: boolean; leftLabel?: string; rightLabel?: string }): Promise<void> {
  const m = await load();
  if (diffEditor) { const old = diffEditor.getModel(); diffEditor.dispose(); if (old) { old.original.dispose(); old.modified.dispose(); } diffEditor = null; }
  // Side by side stays side by side in a narrow panel (Monaco would switch to inline under 900px);
  // long lines wrap so both sides stay readable; no sticky header over the changed lines.
  diffEditor = m.editor.createDiffEditor(host, {
    readOnly: true, automaticLayout: true, renderSideBySide: !(diffInline = !!(opts && opts.inline)), useInlineViewWhenSpaceIsLimited: false, enableSplitViewResizing: true,
    minimap: { enabled: false }, scrollBeyondLastLine: false, wordWrap: 'on', diffWordWrap: 'on', stickyScroll: { enabled: false },
    fontFamily: css('--mono') || 'monospace', fontSize: 12, lineHeight: 18, originalEditable: false, renderOverviewRuler: false,
  });
  applyTheme(m);
  diffEditor.setModel({ original: m.editor.createModel(left, undefined, m.Uri.file(`/__left/${rel}`)), modified: m.editor.createModel(right, undefined, m.Uri.file(`/__right/${rel}`)) });
}
/** Show the open diff side by side or inline. */
export function setDiffInline(inline: boolean): void { diffInline = inline; if (diffEditor) diffEditor.updateOptions({ renderSideBySide: !inline }); }
/** Is the open diff shown side by side with both panes visible (for tests)? */
export function diffSideBySide(): boolean {
  if (!diffEditor || diffInline) return false;
  const o = diffEditor.getOriginalEditor().getLayoutInfo(), n = diffEditor.getModifiedEditor().getLayoutInfo();
  return o.width > 80 && n.width > 80;
}
/** Lines changed in the open diff, for tests. */
export function diffChanges(): number { return diffEditor ? (diffEditor.getLineChanges() || []).length : -1; }
/** Close the diff editor. */
export function closeDiff(): void { if (diffEditor) { const old = diffEditor.getModel(); diffEditor.dispose(); if (old) { old.original.dispose(); old.modified.dispose(); } diffEditor = null; } }

/** Mark changed lines (from git) in the editor gutter: added, modified and deleted. */
export function setChangeMarks(rel: string, marks: { line: number; end: number; kind: 'added' | 'modified' | 'deleted' }[]): void {
  const m = (window as any).monaco;
  const f = files.get(rel);
  if (!m || !f) return;
  const old = (f as any).marks || [];
  (f as any).marks = f.model.deltaDecorations(old, marks.map((k) => ({ range: new m.Range(k.line, 1, k.end, 1), options: { isWholeLine: true, linesDecorationsClassName: `ca-git-${k.kind}` } })));
}

/** Current highlighted range, for tests: `[from, to]` or null. */
export function highlighted(): [number, number] | null {
  if (!decorations) return null;
  const r = decorations.getRanges()[0];
  return r ? [r.startLineNumber, r.endLineNumber] : null;
}

/** State of the open file for tests: line count, language, path, whether it has unsaved edits and whether it is read-only. */
export function current(): { lines: number; language: string; path: string; dirty: boolean; readOnly: boolean } | null {
  const model = editor && editor.getModel();
  return model ? { lines: model.getLineCount(), language: model.getLanguageId(), path: currentRel, dirty: isDirty(currentRel), readOnly } : null;
}
/** Type text at the end of the open file, for tests. */
export function appendText(text: string): void {
  const m = (window as any).monaco;
  const model = editor && editor.getModel();
  if (!m || !model) return;
  const line = model.getLineCount();
  editor.executeEdits('test', [{ range: new m.Range(line, model.getLineMaxColumn(line), line, model.getLineMaxColumn(line)), text }]);
}
