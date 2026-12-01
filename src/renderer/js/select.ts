/*
 * Code Atlas renderer — custom select.
 *
 * Replaces every native <select> by a styled trigger and a listbox popup that
 * lives on <body> (position: fixed, flips up/down, never clipped). The native
 * element stays in the DOM (hidden), so `select.value = …`, `change` events
 * and existing code keep working: a `value` setter and a MutationObserver
 * keep the label in sync.
 *
 *   keyboard: Enter / Space / ↓ open · ↑ ↓ Home End move · Enter pick · Esc close · type to jump
 *   <option data-desc="…"> adds a second line under the label
 */
import { icon } from './icons.js';

let pop: HTMLElement | null = null;
let openFor: { wrap: HTMLElement; close(): void } | null = null;

/** Close the open dropdown popup. */
function closePopup(): void {
  if (pop) { pop.remove(); pop = null; }
  if (openFor) { openFor.wrap.classList.remove('open'); openFor = null; }
}

/** Replace one <select> (idempotent). */
export function enhance(sel: HTMLSelectElement): void {
  if (sel.dataset.enhanced) return;
  sel.dataset.enhanced = '1';
  const wrap = document.createElement('div');
  wrap.className = 'sel';
  if (sel.id) wrap.dataset.for = sel.id;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'sel-btn';
  btn.setAttribute('aria-haspopup', 'listbox');
  const label = document.createElement('span');
  label.className = 'sel-label';
  btn.append(label, icon('chevron-down'));
  for (const a of ['title', 'aria-label']) { const v = sel.getAttribute(a); if (v) btn.setAttribute(a, v); }
  sel.before(wrap);
  wrap.append(btn, sel);
  sel.classList.add('native');
  sel.tabIndex = -1;
  sel.setAttribute('aria-hidden', 'true');

  const refresh = () => {
    const o = sel.options[sel.selectedIndex];
    label.textContent = o ? o.textContent || '' : '';
    btn.disabled = sel.disabled;
    wrap.hidden = sel.hidden;
  };
  // Programmatic `.value = …` must update the label too.
  const d = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!;
  /** Keep the native select's value setter in sync with the custom control. */
  Object.defineProperty(sel, 'value', { configurable: true, /** The native value. */ get() { return d.get!.call(sel); }, /** Set the native value and refresh the custom control. */ set(v: string) { d.set!.call(sel, v); refresh(); } });
  sel.addEventListener('change', refresh);
  new MutationObserver(refresh).observe(sel, { childList: true, subtree: true, attributes: true, characterData: true });
  refresh();

  const choose = (i: number) => {
    const o = sel.options[i];
    if (!o || o.disabled) return;
    d.set!.call(sel, o.value);
    refresh();
    sel.dispatchEvent(new Event('input', { bubbles: true }));
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    closePopup();
    btn.focus();
  };

  const open = () => {
    if (sel.disabled) return;
    closePopup();
    wrap.classList.add('open');
    const list = document.createElement('div');
    list.className = 'sel-pop';
    list.setAttribute('role', 'listbox');
    let active = Math.max(0, sel.selectedIndex);
    const items = [...sel.options].map((o, i) => {
      const el = document.createElement('div');
      el.className = 'sel-opt' + (i === sel.selectedIndex ? ' selected' : '');
      el.setAttribute('role', 'option');
      el.setAttribute('aria-selected', String(i === sel.selectedIndex));
      if (o.disabled) el.setAttribute('aria-disabled', 'true');
      const text = document.createElement('span');
      text.className = 'sel-text';
      text.textContent = o.textContent || '';
      if (o.dataset.desc) { const ds = document.createElement('span'); ds.className = 'sel-desc'; ds.textContent = o.dataset.desc; text.appendChild(ds); }
      const check = icon('check', 'sel-check');
      el.append(check, text);
      el.addEventListener('mousemove', () => { if (active !== i) { active = i; paint(); } });
      el.addEventListener('mousedown', (e) => { e.preventDefault(); choose(i); });
      list.appendChild(el);
      return el;
    });
    const paint = () => { items.forEach((el, i) => el.classList.toggle('active', i === active)); items[active]?.scrollIntoView({ block: 'nearest' }); };
    // A modal <dialog> sits in the top layer: the popup must live inside it to be seen.
    const host = (wrap.closest('dialog[open]') as HTMLElement | null) || document.body;
    host.appendChild(list);
    pop = list;
    const place = () => {
      const r = btn.getBoundingClientRect();
      list.style.minWidth = `${Math.max(160, r.width)}px`;
      const h = Math.min(320, list.scrollHeight + 2);
      const below = window.innerHeight - r.bottom - 8, above = r.top - 8;
      const up = below < Math.min(h, 200) && above > below;
      list.style.maxHeight = `${Math.max(120, Math.min(320, up ? above : below))}px`;
      list.style.left = `${Math.min(Math.max(8, r.left), window.innerWidth - list.offsetWidth - 8)}px`;
      list.style.top = up ? `${Math.max(8, r.top - Math.min(h, above) - 4)}px` : `${r.bottom + 4}px`;
    };
    place();
    paint();
    let typed = '', typedAt = 0;
    const onKey = (e: KeyboardEvent) => {
      if (!pop) return;
      const n = items.length;
      if (e.key === 'ArrowDown') active = Math.min(n - 1, active + 1);
      else if (e.key === 'ArrowUp') active = Math.max(0, active - 1);
      else if (e.key === 'Home') active = 0;
      else if (e.key === 'End') active = n - 1;
      else if (e.key === 'Enter' || e.key === ' ') { choose(active); e.preventDefault(); e.stopPropagation(); cleanup(); return; }
      else if (e.key === 'Escape' || e.key === 'Tab') { closePopup(); cleanup(); btn.focus(); e.preventDefault(); e.stopPropagation(); return; }
      else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey) {
        const now = Date.now();
        typed = now - typedAt > 700 ? e.key.toLowerCase() : typed + e.key.toLowerCase();
        typedAt = now;
        const at = [...sel.options].findIndex((o) => (o.textContent || '').trim().toLowerCase().startsWith(typed));
        if (at >= 0) active = at;
      } else return;
      e.preventDefault();
      e.stopPropagation();
      paint();
    };
    const onOutside = (e: MouseEvent) => { if (!list.contains(e.target as Node) && !wrap.contains(e.target as Node)) { closePopup(); cleanup(); } };
    const onMove = () => { closePopup(); cleanup(); };
    const cleanup = () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('mousedown', onOutside, true);
      window.removeEventListener('resize', onMove);
      window.removeEventListener('blur', onMove);
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('mousedown', onOutside, true);
    window.addEventListener('resize', onMove);
    window.addEventListener('blur', onMove);
    openFor = { wrap, close: () => { closePopup(); cleanup(); } };
  };

  btn.addEventListener('click', () => { if (wrap.classList.contains('open')) { if (openFor) openFor.close(); } else open(); });
  btn.addEventListener('keydown', (e) => { if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) { e.preventDefault(); open(); } });
}

/** Enhance every select under `root` (call again after adding new ones). */
export function enhanceAll(root: ParentNode = document): void {
  for (const s of root.querySelectorAll<HTMLSelectElement>('select:not([data-enhanced])')) enhance(s);
}
