/*
 * Code Atlas renderer — the file viewer: one read-only Monaco editor, loaded on first use.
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

/** Define the Monaco theme from the app's CSS variables and apply it. */
function applyTheme(m: any): void {
  const dark = document.documentElement.dataset.theme === 'dark';
  const hex = (v: string, fallback: string) => { const c = css(v); return /^#[0-9a-f]{6}$/i.test(c) ? c : fallback; };
  const bg = hex('--code-bg', dark ? '#12151a' : '#e9ecf1');
  const rule = (token: string, v: string, fb: string, style = '') => ({ token, foreground: hex(v, fb).slice(1), ...(style ? { fontStyle: style } : {}) });
  const name = dark ? 'ca-dark' : 'ca-light';
  m.editor.defineTheme(name, {
    base: dark ? 'vs-dark' : 'vs', inherit: true,
    rules: [
      rule('keyword', '--hl-kw', '#8839ef'), rule('keyword.json', '--hl-attr', '#0e7490'), rule('string', '--hl-str', '#2f7d32'), rule('string.escape', '--hl-num', '#b45309'),
      rule('regexp', '--hl-str', '#2f7d32'), rule('number', '--hl-num', '#b45309'), rule('comment', '--hl-com', '#8a919c', 'italic'),
      rule('type', '--hl-type', '#c2410c'), rule('type.identifier', '--hl-type', '#c2410c'), rule('predefined', '--hl-fn', '#1e66f5'),
      rule('tag', '--hl-attr', '#0e7490'), rule('attribute.name', '--hl-attr', '#0e7490'), rule('metatag', '--hl-kw', '#8839ef'),
    ],
    colors: {
      'editor.background': bg,
      'editor.foreground': hex('--text', dark ? '#d8dde6' : '#1f2430'),
      'editorLineNumber.foreground': hex('--faint', '#8a919c'),
      'editorGutter.background': bg,
      'editor.selectionBackground': dark ? '#3a4a6b88' : '#b9cdf588',
      'editorIndentGuide.background1': dark ? '#ffffff14' : '#00000014',
    },
  });
  m.editor.setTheme(name);
}

/** Re-apply the theme (after the app theme changed). */
export function retheme(): void { if (editor) applyTheme((window as any).monaco); }

/**
 * Show `text` (the file `rel`) in the viewer, highlighting and scrolling to lines from–to.
 * The language comes from the file name.
 */
export async function show(host: HTMLElement, text: string, rel: string, from?: number, to?: number): Promise<void> {
  const m = await load();
  if (!editor) {
    editor = m.editor.create(host, {
      readOnly: true, domReadOnly: true, automaticLayout: true, minimap: { enabled: false }, scrollBeyondLastLine: false,
      renderLineHighlight: 'none', contextmenu: false, links: false, occurrencesHighlight: 'off', selectionHighlight: false,
      fontFamily: css('--mono') || 'monospace', fontSize: 12, lineHeight: 18, padding: { top: 6, bottom: 6 },
      folding: true, stickyScroll: { enabled: true }, smoothScrolling: true, guides: { indentation: true }, renderWhitespace: 'none',
      lineNumbersMinChars: 4, glyphMargin: false, quickSuggestions: false, hover: { enabled: false },
    });
    applyTheme(m);
  }
  const old = editor.getModel();
  const model = m.editor.createModel(text, undefined, m.Uri.file('/' + rel));
  editor.setModel(model);
  if (old) old.dispose();
  decorations = editor.createDecorationsCollection(from ? [{
    range: new m.Range(from, 1, to || from, 1),
    options: { isWholeLine: true, className: 'ca-hl-line', linesDecorationsClassName: 'ca-hl-gutter' },
  }] : []);
  editor.setScrollTop(0);
  editor.layout();
  if (from) {
    // The pane may have just been shown (zero height): reveal again once it has its size.
    const reveal = () => { editor.layout(); editor.revealLineNearTop(Math.max(1, from - 3)); };
    reveal();
    requestAnimationFrame(reveal);
    setTimeout(reveal, 150);
  }
}

/** Current highlighted range, for tests: `[from, to]` or null. */
export function highlighted(): [number, number] | null {
  if (!decorations) return null;
  const r = decorations.getRanges()[0];
  return r ? [r.startLineNumber, r.endLineNumber] : null;
}

/** Text and line count of the open file, for tests. */
export function current(): { lines: number; language: string } | null {
  const model = editor && editor.getModel();
  return model ? { lines: model.getLineCount(), language: model.getLanguageId() } : null;
}
