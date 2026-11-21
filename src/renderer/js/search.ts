/* Code Atlas renderer — search box with keyboard navigation. */
import { $, h, debounce, short } from './util.js';
import { kindColor } from './palette.js';
import type { Model } from '../../shared/model.js';
import type { IndexNode } from '../../shared/types.js';

export function init(getModel: () => Model | null, onPick: (id: string) => void): void {
  const input = $<HTMLInputElement>('#search');
  const box = $('#searchResults');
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
    if (!items.length) { close(); return; }
    items.forEach((n, i) => {
      const el = h('div.item', { onmousedown: (e: MouseEvent) => { e.preventDefault(); pick(i); } },
        h('span.kind-tag', h('span.dot', { style: { background: kindColor(n.kind) } }), n.kind),
        h('div', { style: { minWidth: '0', flex: '1' } },
          h('div', h('b', n.name), n.status ? h('span.status-tag.status-' + n.status, n.status) : null),
          h('div.path', n.id),
          n.doc && n.doc.summary ? h('div.doc', short(n.doc.summary, 110)) : null,
          n.routes ? h('div.doc', n.routes.map((r) => `${r.method || 'ANY'} ${r.path}`).join(', ')) : null));
      if (i === active) el.classList.add('active');
      box.appendChild(el);
    });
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
  document.addEventListener('keydown', (e) => {
    const a = document.activeElement;
    if ((e.key === '/' || (e.key === 'k' && (e.metaKey || e.ctrlKey))) && a !== input && !(a && /INPUT|TEXTAREA|SELECT/.test(a.tagName))) {
      input.focus(); input.select(); e.preventDefault();
    }
  });
}
