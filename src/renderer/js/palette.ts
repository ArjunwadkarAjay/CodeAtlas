/* Code Atlas renderer — colours for kinds and relations. */
import { KIND_INFO } from '../../shared/model.js';

const KIND: Record<string, string> = {
  repository: '#5b6475', package: '#6d7586', dir: '#7d8594', module: '#7a7fb0', namespace: '#7a7fb0', file: '#9aa0aa',
  class: '#4f6bd8', struct: '#3f8fd1', interface: '#7b5cd6', trait: '#9152c7', protocol: '#9152c7', enum: '#b8559b',
  record: '#3f9fb0', object: '#5579c4', impl: '#6b7bd0', extension: '#6b7bd0', type: '#8c79c9', union: '#8c79c9', table: '#4c8f8a',
  function: '#2f9e6d', method: '#3aa58a', ['constructor']: '#4aa36a', accessor: '#6aa86a', component: '#1f9cb5', hook: '#2aa0a0',
  test: '#b07c2c', macro: '#9a8f3a',
  field: '#c28a2c', enum_member: '#c26f6f', constant: '#d07b3a', variable: '#c79a46', column: '#b5874d',
};
const REL: Record<string, string> = {
  calls: '#4a69bd', renders: '#1f9cb5', instantiates: '#2f9e6d', injects: '#8e5bd0',
  extends: '#d9822b', implements: '#c4692a', overrides: '#b5583a', uses_type: '#7a86a6',
  reads: '#8b9bb4', writes: '#c2557a', throws: '#d64545', decorated_by: '#a07cc5', uses: '#9aa3b2',
  imports: '#6f7f99', exports: '#5f8f99', depends_on: '#5b6475',
  http_calls: '#e0559b', messages: '#c4469e',
  tested_by: '#b07c2c', member: '#b9bec6',
};
const LEVEL_TINT: Record<string, [string, string]> = {
  folder: ['#e8eaee', '#262a32'], module: ['#e9e9f4', '#272838'], file: ['#f1f2f4', '#23272e'],
  type: ['#e6ebf8', '#232a3d'], callable: ['#e4f3ec', '#1f3029'], value: ['#f7efe1', '#33291b'],
};

/** Look up an own property, or undefined. */
const own = <T>(o: Record<string, T>, k: string): T | undefined => (Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);

/** Colour of a node kind. */
export const kindColor = (k: string) => own(KIND, k) || '#9aa0aa';
/** Colour of a relation. */
export const relColor = (r: string) => own(REL, r) || '#9aa3b2';
/** A tint of a kind colour for the current theme. */
export function kindTint(k: string, dark: boolean): string {
  const info = own(KIND_INFO, k);
  const t = LEVEL_TINT[info ? info.level : 'file'] || LEVEL_TINT.file;
  return dark ? t[1] : t[0];
}
