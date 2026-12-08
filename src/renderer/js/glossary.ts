/*
 * Code Atlas renderer — what each metric, score and rule label means, in short sentences, shown behind a small ⓘ.
 *
 *   TIPS        key → [what it is, how to read it]
 *   info(key)   the ⓘ icon with its tooltip (hover or focus)
 *   initTips()  one floating tooltip for every element with `data-tip` (fast, styled, never clipped by a panel)
 */
import { h } from './util.js';
import { icon } from './icons.js';

/** What a measure is, and how to read its value (shared with the IDE: src/shared/glossary.ts). */
export { TIPS, METRIC_TIP, tipText } from '../../shared/glossary.js';
import { TIPS } from '../../shared/glossary.js';


/** A small ⓘ with the tooltip of a measure (`key` in TIPS) or a given text. */
export function info(key: string, text?: string): HTMLElement {
  const t = TIPS[key];
  const tip = text || (t ? `${t[0]}\n${t[1]}` : key);
  return h('span.info-tip', { 'data-tip': tip, tabindex: '0', role: 'img', 'aria-label': tip }, icon('info'));
}

let tipEl: HTMLElement | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let current: HTMLElement | null = null;

/** Show the floating tooltip of an element with `data-tip` (first line bold), placed next to it inside the window. */
function show(target: HTMLElement): void {
  const text = target.dataset.tip || '';
  if (!text) return;
  current = target;
  if (!tipEl) { tipEl = h('div.tip-pop', { role: 'tooltip' }); document.body.appendChild(tipEl); }
  const [first, ...rest] = text.split('\n');
  tipEl.textContent = '';
  tipEl.append(h('div.tip-what', first), ...rest.map((l) => h('div.tip-read', l)));
  tipEl.hidden = false;
  const r = target.getBoundingClientRect(), w = tipEl.offsetWidth, ht = tipEl.offsetHeight;
  let x = r.left + r.width / 2 - w / 2, y = r.bottom + 8;
  x = Math.max(8, Math.min(window.innerWidth - w - 8, x));
  if (y + ht > window.innerHeight - 8) y = r.top - ht - 8;
  tipEl.style.left = `${x}px`;
  tipEl.style.top = `${y}px`;
}
/** Hide the tooltip. */
function hide(): void { if (timer) clearTimeout(timer); timer = null; current = null; if (tipEl) tipEl.hidden = true; }

/** Wire the tooltips: hover (after a short delay) or keyboard focus on any `[data-tip]` shows it; leaving, a click, or scrolling the panel that holds it hides it. */
export function initTips(): void {
  document.addEventListener('mouseover', (e) => {
    const t = (e.target as Element).closest?.('[data-tip]') as HTMLElement | null;
    if (!t) { hide(); return; }
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => show(t), 180);
  });
  document.addEventListener('focusin', (e) => { const t = (e.target as Element).closest?.('[data-tip]') as HTMLElement | null; if (t) show(t); });
  document.addEventListener('focusout', hide);
  // only a scroll of what holds the tip moves it away (a chat or log scrolling elsewhere does not)
  document.addEventListener('scroll', (e) => { const t = e.target as Node; if (current && (t === document || (t instanceof Node && t.contains(current)))) hide(); }, true);
  document.addEventListener('mousedown', hide);
}
