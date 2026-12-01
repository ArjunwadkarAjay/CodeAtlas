/*
 * Code Atlas renderer — inline icon set. Icons are <symbol>s in index.html's
 * sprite; `icon(name)` returns a themed <svg> (currentColor) that uses one.
 */
const NS = 'http://www.w3.org/2000/svg';

/** Names of the icons: sprite symbols in index.html plus the stroke paths in PATHS. */
export type IconName = 'chevron-right' | 'chevron-left' | 'chevron-down' | 'arrow-right' | 'arrow-left' | 'skip-start' | 'skip-end'
  | 'check' | 'x' | 'home' | 'fit' | 'reset' | 'zoom-in' | 'zoom-out' | 'search' | 'sparkle' | 'plus' | 'folder' | 'file'
  | keyof typeof PATHS;

/**
 * Stroke icons drawn inline (24×24, currentColor), in the style of the activity bar.
 * Each value is one or more SVG path `d` strings; `c:` entries are circles "cx cy r".
 */
const PATHS = {
  help: ['M9.1 9a3 3 0 0 1 5.8 1c0 2-3 2.5-3 4.5', 'M12 17.5v.01', 'c:12 12 9'],
  refresh: ['M20 11a8 8 0 0 0-14.6-4.5L4 8', 'M4 4v4h4', 'M4 13a8 8 0 0 0 14.6 4.5L20 16', 'M20 20v-4h-4'],
  more: ['M5 12h.01', 'M12 12h.01', 'M19 12h.01'],
  history: ['M3 12a9 9 0 1 0 3-6.7L3 8', 'M3 3v5h5', 'M12 7v5l3 2'],
  save: ['M5 3h11l3 3v13a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2z', 'M8 3v5h7V3', 'M8 21v-7h8v7'],
  undo: ['M9 14L4 9l5-5', 'M4 9h11a5 5 0 0 1 0 10h-4'],
  diff: ['M12 3v18', 'M5 8h4', 'M7 6v4', 'M15 16h4', 'M4 3h16v18H4z'],
  branch: ['c:6 5 2', 'c:6 19 2', 'c:18 7 2', 'M6 7v10', 'M18 9c0 5-6 4-11.5 8'],
  commit: ['c:12 12 3.5', 'M3 12h5.5', 'M15.5 12H21'],
  'arrow-up': ['M12 19V5', 'M6 11l6-6 6 6'],
  'arrow-down': ['M12 5v14', 'M6 13l6 6 6-6'],
  sync: ['M17 4l3 3-3 3', 'M20 7H9a5 5 0 0 0-5 5', 'M7 20l-3-3 3-3', 'M4 17h11a5 5 0 0 0 5-5'],
  minus: ['M5 12h14'],
  external: ['M14 4h6v6', 'M20 4l-9 9', 'M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5'],
  terminal: ['M4 5h16v14H4z', 'M7 10l3 2-3 2', 'M12 15h4'],
  graph: ['c:6 6 2.2', 'c:18 7 2.2', 'c:12 18 2.2', 'M8.2 6.6l7.6.3', 'M7.2 8l3.7 8', 'M16.9 9l-3.8 7'],
  filter: ['M4 5h16l-6 7.5V19l-4 2v-8.5z'],
  list: ['M8 6h12', 'M8 12h12', 'M8 18h12', 'M4 6h.01', 'M4 12h.01', 'M4 18h.01'],
  rules: ['M5 4h11l3 3v13H5z', 'M8 10h8', 'M8 14h8', 'M8 18h5'],
  edit: ['M4 20h4L19 9l-4-4L4 16z', 'M13.5 6.5l4 4'],
  lock: ['M6 11h12v9H6z', 'M8.5 11V8a3.5 3.5 0 0 1 7 0v3'],
  unlock: ['M6 11h12v9H6z', 'M8.5 11V8a3.5 3.5 0 0 1 6.8-1.2'],
  trash: ['M4 7h16', 'M10 11v6', 'M14 11v6', 'M6 7l1 13h10l1-13', 'M9 7V4h6v3'],
  send: ['M12 19V5', 'M6 11l6-6 6 6'],
  stop: ['M7 7h10v10H7z'],
  wand: ['M5 19L16 8', 'M14 6l4 4', 'M18 3v3', 'M21 6h-3', 'M7 3v2', 'M8 4H6'],
  info: ['c:12 12 9', 'M12 11v6', 'M12 7.5v.01'],
  chat: ['M5 5h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-8l-4 4v-4H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z'],
  layers: ['M12 3l9 5-9 5-9-5z', 'M3 13l9 5 9-5'],
  book: ['M5 4.5A1.5 1.5 0 0 1 6.5 3H20v15H6.5A1.5 1.5 0 0 0 5 19.5z', 'M5 19.5A1.5 1.5 0 0 0 6.5 21H20'],
  gauge: ['M4 15a8 8 0 1 1 16 0', 'M12 15l4-5'],
  cycle: ['M17 3l3 3-3 3', 'M20 6H8a4 4 0 0 0-4 4', 'M7 21l-3-3 3-3', 'M4 18h12a4 4 0 0 0 4-4'],
  flame: ['M12 21c4 0 7-3 7-7 0-4-3-6-4-9-1 3-3 4-4 4 0-2-1-4-3-5 0 4-4 6-4 10 0 4 3 7 8 7z'],
  settings: ['c:12 12 3', 'M12 2v3', 'M12 19v3', 'M2 12h3', 'M19 12h3', 'M4.9 4.9L7 7', 'M17 17l2.1 2.1', 'M4.9 19.1L7 17', 'M17 7l2.1-2.1'],
  globe: ['c:12 12 9', 'M3 12h18', 'M12 3a14 14 0 0 1 0 18', 'M12 3a14 14 0 0 0 0 18'],
  link: ['M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1', 'M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1'],
  play: ['M7 5v14l11-7z'],
  skip: ['M6 5v14l9-7z', 'M18 5v14'],
  target: ['c:12 12 8', 'c:12 12 3'],
  copy: ['M8 8h12v12H8z', 'M4 16V4h12'],
  check2: ['M5 12.5l4.5 4.5L19 7.5'],
  shield: ['M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6z', 'M9 12l2 2 4-4'],
  columns: ['M4 5h4v14H4z', 'M10 5h4v9h-4z', 'M16 5h4v6h-4z'],
  wheel: ['c:12 12 8', 'M6.5 7.5Q12 12 17.5 16', 'M17.5 7.5Q12 12 9 19'],
  treemap: ['M4 4h16v16H4z', 'M12 4v16', 'M12 11h8', 'M4 14h8', 'M16 11v9'],
  lens: ['c:12 12 8', 'M12 4a8 8 0 0 1 0 16z'],
  layout: ['M5 4h5v5H5z', 'M14 15h5v5h-5z', 'M5 15h5v5H5z', 'M7.5 9v6', 'M10 17.5h4'],
  flow: ['M3 6h5v5H3z', 'M16 13h5v5h-5z', 'M8 8.5h3.5a2 2 0 0 1 2 2v3a2 2 0 0 0 2 2H16'],
  'sev-error': ['c:12 12 9', 'M9 9l6 6', 'M15 9l-6 6'],
  'sev-warning': ['M12 3.5l9.5 16.5h-19z', 'M12 10v4', 'M12 17v.01'],
  'sev-info': ['c:12 12 9', 'M12 11v6', 'M12 7.5v.01'],
  'sev-hint': ['c:12 12 5'],
};

/** A themed icon drawn from PATHS (inline) or the sprite; size comes from CSS (`.ico`, 16px by default). */
export function icon(name: IconName, cls = ''): SVGElement {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', `ico i-${name} ${cls}`.trim());
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const drawn = (PATHS as Record<string, string[]>)[name];
  if (drawn) {
    for (const d of drawn) {
      if (d.startsWith('c:')) {
        const [cx, cy, r] = d.slice(2).split(' ');
        const c = document.createElementNS(NS, 'circle');
        c.setAttribute('cx', cx); c.setAttribute('cy', cy); c.setAttribute('r', r);
        svg.appendChild(c);
      } else {
        const p = document.createElementNS(NS, 'path');
        p.setAttribute('d', d);
        svg.appendChild(p);
      }
    }
    svg.classList.add('ico-line');
    return svg;
  }
  const use = document.createElementNS(NS, 'use');
  use.setAttribute('href', `#i-${name}`);
  svg.appendChild(use);
  return svg;
}

/** An icon-only button with a tooltip (and an accessible label). */
export function iconButton(name: IconName, title: string, onclick: (e: MouseEvent) => void, opts: { id?: string; cls?: string; disabled?: boolean } = {}): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `ibtn${opts.cls ? ' ' + opts.cls : ''}`;
  if (opts.id) b.id = opts.id;
  b.title = title;
  b.setAttribute('aria-label', title);
  if (opts.disabled) b.disabled = true;
  b.appendChild(icon(name));
  b.addEventListener('click', (e) => { e.stopPropagation(); onclick(e); });
  return b;
}


/** A large action row (icon tile, title, one-line description), like VS Code's welcome actions. */
export function actionItem(name: IconName, title: string, desc: string, onclick: () => void, opts: { id?: string; primary?: boolean; disabled?: boolean } = {}): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `action-item${opts.primary ? ' primary-action' : ''}`;
  if (opts.id) b.id = opts.id;
  if (opts.disabled) b.disabled = true;
  b.title = desc;
  const tile = document.createElement('span');
  tile.className = 'ai-tile';
  tile.appendChild(icon(name));
  const text = document.createElement('span');
  text.className = 'ai-text';
  const t = document.createElement('span');
  t.className = 'ai-title';
  t.textContent = title;
  const d = document.createElement('span');
  d.className = 'ai-desc';
  d.textContent = desc;
  text.append(t, d);
  b.append(tile, text);
  b.addEventListener('click', () => onclick());
  return b;
}
