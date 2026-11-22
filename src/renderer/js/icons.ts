/*
 * Code Atlas renderer — inline icon set. Icons are <symbol>s in index.html's
 * sprite; `icon(name)` returns a themed <svg> (currentColor) that uses one.
 */
const NS = 'http://www.w3.org/2000/svg';

/** Names of the inline icons. */
export type IconName = 'chevron-right' | 'chevron-left' | 'chevron-down' | 'arrow-right' | 'arrow-left' | 'skip-start' | 'skip-end'
  | 'check' | 'x' | 'home' | 'fit' | 'reset' | 'zoom-in' | 'zoom-out' | 'search' | 'sparkle' | 'plus' | 'folder' | 'file';

/** A themed icon; size comes from CSS (`.ico`, 16px by default). */
export function icon(name: IconName, cls = ''): SVGElement {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', `ico i-${name} ${cls}`.trim());
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(NS, 'use');
  use.setAttribute('href', `#i-${name}`);
  svg.appendChild(use);
  return svg;
}
