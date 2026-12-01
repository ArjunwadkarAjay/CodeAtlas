/*
 * The UI must read as one product: no tool names in user-visible strings.
 * String literals in the renderer, the menu and index.html are scanned
 * (identifiers, comments and the Settings ▸ About credits list are exempt).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import * as ts from 'typescript';

const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const BRANDS = /open\s?wiki|ast-?grep|\bpi\b(?!\s*[=<>])|\.openwiki|--init|--update/i;
const ALLOWED = (text: string) => /^(ast-grep|OpenWiki|pi coding agent|pi|pi-cli)$/.test(text); // credits names; engine ids

function stringsIn(file: string): { text: string; line: number }[] {
  const src = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.ES2022, true);
  const out: { text: string; line: number }[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)) {
      out.push({ text: n.text, line: src.getLineAndCharacterOfPosition(n.getStart()).line + 1 });
    }
    ts.forEachChild(n, visit);
  };
  visit(src);
  return out;
}

test('no tool names in user-visible UI text', () => {
  const files = [...fs.readdirSync(path.join(ROOT, 'src', 'renderer', 'js')).filter((f) => f.endsWith('.ts') && f !== 'globals.d.ts').map((f) => path.join(ROOT, 'src', 'renderer', 'js', f)), path.join(ROOT, 'src', 'main', 'menu.ts')];
  const bad: string[] = [];
  for (const f of files) for (const s of stringsIn(f)) if (BRANDS.test(s.text) && !ALLOWED(s.text)) bad.push(`${path.relative(ROOT, f)}:${s.line}  ${s.text.slice(0, 90)}`);
  const html = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'index.html'), 'utf8').replace(/<!--[\s\S]*?-->/g, '').replace(/<script[\s\S]*?<\/script>/g, '');
  // The AI engine picker names the CLIs the user chooses between (like Claude Code or Gemini CLI).
  html.split('\n').forEach((l, i) => { if (!/name="aiEngine"/.test(l) && BRANDS.test(l.replace(/<[^>]+>/g, (t) => (/(title|placeholder|aria-label|alt)=/.test(t) ? t : '')))) bad.push(`index.html:${i + 1}  ${l.trim().slice(0, 90)}`); });
  assert.deepEqual(bad, [], 'branded strings in the UI:\n' + bad.join('\n'));
});

test('messages shown from the main process are neutral too', () => {
  const bad: string[] = [];
  for (const f of ['openwiki.ts', 'pi.ts']) {
    const text = fs.readFileSync(path.join(ROOT, 'src', 'main', f), 'utf8');
    for (const m of text.matchAll(/export const (MISSING|PI_MISSING)\s*=\s*([`'"])([\s\S]*?)\2;/g)) if (BRANDS.test(m[3])) bad.push(`${f} ${m[1]}: ${m[3].slice(0, 80)}`);
  }
  assert.deepEqual(bad, []);
});
