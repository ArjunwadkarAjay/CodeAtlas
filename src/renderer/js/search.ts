/* Code Atlas renderer — search box with keyboard navigation. */
import { $, h, debounce, short } from './util.js';
import { kindColor } from './palette.js';
import type { Model } from '../../shared/model.js';
import type { IndexNode } from '../../shared/types.js';

/** Focus the search box (command: Go to symbol). */
export function focus(): void { const i = document.getElementById('search') as HTMLInputElement | null; if (i) { i.focus(); i.select(); } }

/** Wire the symbol search box: results popup, keys and picking. */
export function init(getModel: () => Model | null, onPick: (id: string) => void): void {
  const input = $<HTMLInputElement>('#search');
  const box = $('#searchResults');
  // The popup lives on <body> so no ancestor's overflow can clip it or cover it.
  document.body.appendChild(box);
  const place = () => {
    const r = input.getBoundingClientRect();
    const w = Math.min(Math.max(r.width, 520), window.innerWidth - 16);
    box.style.width = `${w}px`;
    box.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - w - 8))}px`;
    box.style.top = `${r.bottom + 6}px`;
  };
  window.addEventListener('resize', () => { if (!box.hidden) place(); });
  /** Bold the first occurrence of each query word. */
  const mark = (text: string, q: string): (Node | string)[] => {
    const words = q.toLowerCase().split(/\s+/).filter((w) => w.length > 1);
    const i = words.length ? text.toLowerCase().indexOf(words[0]) : -1;
    if (i < 0) return [text];
    const m = document.createElement('mark');
    m.textContent = text.slice(i, i + words[0].length);
    return [text.slice(0, i), m, text.slice(i + words[0].length)];
  };
  let items: IndexNode[] = [];
  let active = 0;

  const close = () => { box.hidden = true; };
  const pick = (i: number) => {
    const n = items[i];
    if (!n) return;
    close();
    input.blur();
    onPick(n.id);
  };
  const draw = () => {
    box.textContent = '';
    if (!items.length) {
      if (!input.value.trim()) { close(); return; }
      box.appendChild(h('div.empty-row', `No matches for “${input.value.trim()}”`));
      place();
      box.hidden = false;
      return;
    }
    items.forEach((n, i) => {
      const el = h('div.item', { onmousedown: (e: MouseEvent) => { e.preventDefault(); pick(i); } },
        h('span.kind-tag', h('span.dot', { style: { background: kindColor(n.kind) } }), n.kind),
        h('div', { style: { minWidth: '0', flex: '1' } },
          h('div', h('b', ...mark(n.name, input.value)), n.status ? h('span.status-tag.status-' + n.status, n.status) : null),
          h('div.path', n.id),
          n.doc && n.doc.summary ? h('div.doc', short(n.doc.summary, 110)) : null,
          n.routes ? h('div.doc', n.routes.map((r) => `${r.method || 'ANY'} ${r.path}`).join(', ')) : null));
      if (i === active) el.classList.add('active');
      box.appendChild(el);
    });
    place();
    box.hidden = false;
  };
  const run = debounce(() => {
    const m = getModel();
    items = m ? m.search(input.value, 14) : [];
    active = 0;
    draw();
  }, 80);
  input.addEventListener('input', run);
  input.addEventListener('focus', () => { if (input.value) run(); });
  input.addEventListener('blur', () => setTimeout(close, 120));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { active = Math.min(items.length - 1, active + 1); draw(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { active = Math.max(0, active - 1); draw(); e.preventDefault(); }
    else if (e.key === 'Enter') { pick(active); e.preventDefault(); }
    else if (e.key === 'Escape') { close(); input.blur(); }
  });
}
