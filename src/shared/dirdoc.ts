/*
 * Folder documentation: what a directory, package or repository says about
 * itself. Resolved from the codebase, in this order:
 *   1. README.md / README / readme.md (first paragraph = summary)
 *   2. the language's package doc: Go doc.go, Java package-info.java,
 *      Python __init__.py, Rust mod.rs / lib.rs, TS/JS index.*, Scala package.scala
 *   3. none
 */
import type { DocInfo } from './types.js';
import * as docstrings from './docstrings.js';

export const README_NAMES = ['README.md', 'readme.md', 'README', 'README.markdown', 'README.txt'];
const PACKAGE_DOCS = ['doc.go', 'package-info.java', '__init__.py', 'mod.rs', 'lib.rs', 'index.ts', 'index.tsx', 'index.js', 'index.mjs', 'package.scala'];

/** Files a folder-doc lookup may read (the indexer lets these through its source filter). */
export const isDirDocFile = (rel: string): boolean => {
  const base = rel.split('/').pop() || '';
  return README_NAMES.includes(base) || PACKAGE_DOCS.includes(base);
};

/** Summary and text of a README: skips the title, badges and HTML. */
export function readmeDoc(text: string): DocInfo | null {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  const paras: string[] = [];
  let cur: string[] = [];
  let inFence = false, titleSeen = false;
  const flush = () => { if (cur.length) paras.push(cur.join(' ').replace(/\s+/g, ' ').trim()); cur = []; };
  for (const raw of lines) {
    const l = raw.trim();
    if (/^(```|~~~)/.test(l)) { inFence = !inFence; flush(); continue; }
    if (inFence) continue;
    if (!l) { flush(); continue; }
    if (/^#{1,6}\s/.test(l)) { flush(); if (!titleSeen && /^#\s/.test(l)) { titleSeen = true; continue; } if (paras.length) break; continue; }
    if (/^(\[!\[|!\[|<)/.test(l) || /^[=-]{3,}$/.test(l) || /^\|/.test(l)) { flush(); continue; }
    cur.push(l);
  }
  flush();
  const first = paras[0];
  if (!first) return null;
  const summary = (first.match(/^.*?[.!?](?=\s|$)/) || [first])[0].slice(0, 240);
  const description = paras.slice(0, 3).join('\n\n').slice(0, 1500);
  return { text: description, summary, description, params: [], returns: [], throws: [], tags: [], source: 'readme' };
}

/** Resolve a folder's docs; `read(rel)` returns a file's text or null when it does not exist. */
export function dirDoc(dir: string, read: (rel: string) => string | null): DocInfo | null {
  const at = (name: string) => (dir ? `${dir}/${name}` : name);
  for (const n of README_NAMES) {
    const t = read(at(n));
    if (t != null) { const d = readmeDoc(t); if (d) return { ...d, source: at(n) }; }
  }
  for (const n of PACKAGE_DOCS) {
    const t = read(at(n));
    if (t == null) continue;
    const d = docstrings.extractForFile(t.split(/\r?\n/), docstrings.langOf(n));
    if (d && d.summary) return { ...d, source: at(n) };
  }
  return null;
}
