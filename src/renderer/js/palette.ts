/* Code Atlas renderer — colours for kinds and relations. */
import { KIND_INFO } from '../../shared/model.js';

// Calm, distinct colours: blues for types, greens and teals for callables, warm tones for values, greys for containers.
const KIND: Record<string, string> = {
  repository: '#52525b', package: '#5f6670', dir: '#71717a', module: '#64748b', namespace: '#64748b', file: '#94979e',
  class: '#2f6bd8', struct: '#2b84c4', interface: '#3a8fb7', trait: '#4d7fa8', protocol: '#4d7fa8', enum: '#c0674a',
  record: '#2e9aa6', object: '#4c79b8', impl: '#5b7fa6', extension: '#5b7fa6', type: '#5c8db0', union: '#5c8db0', table: '#3f8a83',
  function: '#2a9468', method: '#2f9c84', ['constructor']: '#45a06a', accessor: '#62a36a', component: '#1d93a8', hook: '#27999a',
  test: '#b0782a', macro: '#958b38',
  field: '#bf8530', enum_member: '#c2705f', constant: '#cc7a3a', variable: '#c09544', column: '#b08449',
};
const REL: Record<string, string> = {
  calls: '#3f6fc4', renders: '#1d93a8', instantiates: '#2a9468', injects: '#5f87b0',
  extends: '#d0802b', implements: '#bd6a2c', overrides: '#b0573a', uses_type: '#7b8496',
  reads: '#8a96a8', writes: '#c0556a', throws: '#d24a4a', decorated_by: '#8a8f9a', uses: '#9aa1ac',
  imports: '#6c7a90', exports: '#5c8a94', depends_on: '#5f6670',
  http_calls: '#d0567e', messages: '#b85a8a',
  tested_by: '#b0782a', member: '#b9bcc3',
};
const LEVEL_TINT: Record<string, [string, string]> = {
  folder: ['#ececee', '#232326'], module: ['#ebedf0', '#222428'], file: ['#f3f3f5', '#202023'],
  type: ['#e8eef6', '#1e242c'], callable: ['#e6f2ec', '#1c2823'], value: ['#f6efe3', '#2b251c'],
};

let kindOver: Record<string, string> = {}, relOver: Record<string, string> = {};
/** Use a colour scheme's kind and relation colours (empty objects restore the defaults). */
export function setScheme(kinds: Record<string, string> = {}, relations: Record<string, string> = {}): void { kindOver = { ...kinds }; relOver = { ...relations }; }
/** The built-in kind and relation colours (for previews and export). */
export const defaults = (): { kinds: Record<string, string>; relations: Record<string, string> } => ({ kinds: { ...KIND }, relations: { ...REL } });

/** Look up an own property, or undefined. */
const own = <T>(o: Record<string, T>, k: string): T | undefined => (Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);

/** Colour of a node kind (an imported colour scheme first). */
export const kindColor = (k: string) => own(kindOver, k) || own(KIND, k) || '#94979e';
/** Colour of a relation (an imported colour scheme first). */
export const relColor = (r: string) => own(relOver, r) || own(REL, r) || '#9aa1ac';
/** A tint of a kind colour for the current theme. */
export function kindTint(k: string, dark: boolean): string {
  const info = own(KIND_INFO, k);
  const t = LEVEL_TINT[info ? info.level : 'file'] || LEVEL_TINT.file;
  return dark ? t[1] : t[0];
}
