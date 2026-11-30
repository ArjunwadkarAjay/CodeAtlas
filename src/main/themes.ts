/*
 * Colour schemes: imported `codeatlas-theme.json` files kept in <userData>/themes (never in a repository).
 * Each file is validated (src/shared/theme.ts validateScheme) on import and again on read.
 */
import * as fs from 'fs';
import * as path from 'path';
import { validateScheme, type ColorScheme } from '../shared/theme.js';

/** The folder that holds the imported schemes. */
const dirOf = (userData: string) => path.join(userData, 'themes');
/** A file name for a scheme name (letters, digits, dot, dash, underscore). */
const fileOf = (userData: string, name: string) => path.join(dirOf(userData), name.replace(/[^\w.-]+/g, '_').slice(0, 64) + '.json');

/** The imported schemes, by name. */
export function listSchemes(userData: string): ColorScheme[] {
  let names: string[] = [];
  try { names = fs.readdirSync(dirOf(userData)).filter((f) => f.endsWith('.json')); } catch { return []; }
  const out: ColorScheme[] = [];
  for (const f of names) {
    try { const r = validateScheme(fs.readFileSync(path.join(dirOf(userData), f), 'utf8')); if (r.ok) out.push(r.scheme); } catch { /* unreadable */ }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** Validate a scheme file's text and store it (a scheme with the same name is replaced). */
export function importScheme(userData: string, text: string): { ok: true; scheme: ColorScheme } | { ok: false; error: string } {
  const r = validateScheme(text);
  if (!r.ok) return r;
  fs.mkdirSync(dirOf(userData), { recursive: true });
  fs.writeFileSync(fileOf(userData, r.scheme.name), JSON.stringify(r.scheme, null, 2));
  return r;
}

/** Remove an imported scheme. */
export function deleteScheme(userData: string, name: string): boolean {
  const f = fileOf(userData, name);
  if (!f.startsWith(dirOf(userData) + path.sep) || !fs.existsSync(f)) return false;
  fs.rmSync(f);
  return true;
}
