/* Code Atlas renderer — small DOM / text helpers. */

export const $ = <T extends Element = HTMLElement>(sel: string, root?: ParentNode): T => (root || document).querySelector(sel) as T;
/** Select all matching elements. */
export const $$ = <T extends Element = HTMLElement>(sel: string, root?: ParentNode): T[] => [...(root || document).querySelectorAll<T>(sel)];

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
/** Escape HTML. */
export const esc = (s: unknown) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ESC[c]);

/** Something that can be a child of an element. */
export type Child = Node | string | number | null | undefined | false | Child[];
/** Attributes for an element. */
export type Attrs = Record<string, unknown> & { style?: Partial<CSSStyleDeclaration>; html?: string };

/** h('div.cls#id', {attr}, ...children) — tiny element builder. */
export function h(tag: string, attrs?: Attrs | Child, ...kids: Child[]): HTMLElement {
  const m = /^([a-z0-9]+)?((?:[.#][\w-]+)*)$/i.exec(tag) || [];
  const el = document.createElement(m[1] || 'div');
  for (const part of (m[2] || '').match(/[.#][\w-]+/g) || []) {
    if (part[0] === '.') el.classList.add(part.slice(1)); else el.id = part.slice(1);
  }
  let a: Attrs | null = null;
  if (attrs && typeof attrs === 'object' && !(attrs instanceof Node) && !Array.isArray(attrs)) a = attrs as Attrs;
  else kids.unshift(attrs as Child);
  for (const [k, v] of Object.entries(a || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'html') el.innerHTML = String(v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  const add = (c: Child) => {
    if (c == null || c === false) return;
    if (Array.isArray(c)) c.forEach(add);
    else el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
  };
  kids.forEach(add);
  return el;
}

/** Delay calls until none arrives for `ms`. */
export function debounce<A extends unknown[]>(fn: (...a: A) => void, ms: number): (...a: A) => void {
  let t: ReturnType<typeof setTimeout> | undefined;
  return (...a: A) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

/** Count with a plural noun. */
export const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
/** Shorten text with an ellipsis. */
export const short = (s: string | undefined, n: number) => (s && s.length > n ? s.slice(0, n - 1) + '…' : s || '');

/** Minimal, safe Markdown (escape first, then format). */
export function md(src: string | undefined | null): string {
  if (!src) return '';
  const text = String(src).replace(/\r\n/g, '\n');
  const blocks: string[] = [];
  const withoutCode = text.replace(/```(\w*)\n([\s\S]*?)```/g, (_m, lang: string, code: string) => {
    blocks.push(`<pre><code class="lang-${esc(lang)}">${esc(code.replace(/\n$/, ''))}</code></pre>`);
    return `\u0000${blocks.length - 1}\u0000`;
  });
  const inline = (s: string) => esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>')
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>');
  const out: string[] = [];
  let list: { t: 'ul' | 'ol'; items: string[] } | null = null;
  let para: string[] = [];
  const flush = () => { if (list) { out.push(`<${list.t}>${list.items.map((i) => `<li>${inline(i)}</li>`).join('')}</${list.t}>`); list = null; } };
  const flushPara = () => { if (para.length) { out.push(`<p>${inline(para.join(' '))}</p>`); para = []; } };
  for (const line of withoutCode.split('\n')) {
    let m: RegExpExecArray | null;
    if (/^\u0000\d+\u0000$/.test(line.trim())) { flushPara(); flush(); out.push(blocks[Number(line.trim().slice(1, -1))]); continue; }
    if ((m = /^(#{1,6})\s+(.*)$/.exec(line))) { flushPara(); flush(); out.push(`<h3>${inline(m[2])}</h3>`); continue; }
    if ((m = /^\s*[-*+]\s+(.*)$/.exec(line))) { flushPara(); if (!list || list.t !== 'ul') { flush(); list = { t: 'ul', items: [] }; } list.items.push(m[1]); continue; }
    if ((m = /^\s*\d+[.)]\s+(.*)$/.exec(line))) { flushPara(); if (!list || list.t !== 'ol') { flush(); list = { t: 'ol', items: [] }; } list.items.push(m[1]); continue; }
    if (!line.trim()) { flushPara(); flush(); continue; }
    flush();
    para.push(line.trim());
  }
  flushPara(); flush();
  return out.join('\n');
}

/** Render a unified diff with add/del colouring. */
export const diffHtml = (diff: string | undefined) => String(diff || '').split('\n').map((l) => {
  const cls = l.startsWith('+') && !l.startsWith('+++') ? 'add' : l.startsWith('-') && !l.startsWith('---') ? 'del' : l.startsWith('@@') ? 'hunk' : '';
  return `<span class="${cls}">${esc(l) || ' '}</span>`;
}).join('');

let toastTimer: ReturnType<typeof setTimeout> | undefined;
/** Show a toast message. */
export function toast(msg: string, kind?: 'error' | 'info', ms?: number): void {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast' + (kind === 'error' ? ' error' : '');
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, ms || (kind === 'error' ? 7000 : 3500));
}

/** Read a CSS variable of the root. */
export const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/**
 * Ask for one line of text in a small modal dialog (Electron has no window.prompt).
 * Resolves to the trimmed text, or null when cancelled or empty.
 */
export function askText(title: string, opts: { label?: string; value?: string; placeholder?: string; ok?: string } = {}): Promise<string | null> {
  return new Promise((resolve) => {
    const input = h('input#askTextInput', { type: 'text', value: opts.value || '', placeholder: opts.placeholder || '', spellcheck: 'false' }) as HTMLInputElement;
    const dlg = h('dialog.ask-text#askTextDialog',
      h('form', { method: 'dialog' },
        h('div.ask-body', h('h3', title), opts.label ? h('label.small', opts.label) : null, input),
        h('div.ask-actions', h('button', { value: 'cancel', type: 'submit' }, 'Cancel'), h('button.primary#askTextOk', { value: 'ok', type: 'submit' }, opts.ok || 'OK')))) as HTMLDialogElement;
    document.body.appendChild(dlg);
    dlg.addEventListener('close', () => { const v = dlg.returnValue === 'ok' ? input.value.trim() : ''; dlg.remove(); resolve(v || null); });
    dlg.showModal();
    input.focus();
    input.select();
  });
}

/**
 * Edit a block of text (YAML, config) in a modal dialog with a monospace editor.
 * `save` runs on Save: resolve to null to close, or to an error message to show and keep editing.
 * Resolves to the saved text, or null when cancelled.
 */
export function editText(title: string, opts: { value: string; label?: string; note?: string; ok?: string; save: (text: string) => Promise<string | null> }): Promise<string | null> {
  return new Promise((resolve) => {
    const ta = h('textarea#editTextArea', { spellcheck: 'false', rows: 18 }) as HTMLTextAreaElement;
    ta.value = opts.value;
    const err = h('div.edit-error#editTextError', { role: 'alert' });
    const ok = h('button.primary#editTextOk', { type: 'button' }, opts.ok || 'Save') as HTMLButtonElement;
    const cancel = h('button#editTextCancel', { type: 'button' }, 'Cancel');
    const dlg = h('dialog.edit-text#editTextDialog',
      h('div.ask-body', h('h3', title), opts.label ? h('div.small', opts.label) : null, ta, opts.note ? h('div.small.muted', opts.note) : null, err),
      h('div.ask-actions', cancel, ok)) as HTMLDialogElement;
    let saved: string | null = null;
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') { e.preventDefault(); const s = ta.selectionStart; ta.setRangeText('  ', s, ta.selectionEnd, 'end'); }
      if (e.key === 's' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); ok.click(); }
    });
    ok.onclick = async () => {
      ok.disabled = true; err.textContent = '';
      try {
        const problem = await opts.save(ta.value);
        if (problem) { err.textContent = problem; return; }
        saved = ta.value;
        dlg.close();
      } catch (e) { err.textContent = (e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''); }
      finally { ok.disabled = false; }
    };
    cancel.onclick = () => dlg.close();
    document.body.appendChild(dlg);
    dlg.addEventListener('close', () => { dlg.remove(); resolve(saved); });
    dlg.showModal();
    ta.focus();
  });
}

/** An IPC error message without Electron's "Error invoking remote method" prefix. */
export const errText = (e: unknown) => String((e as Error)?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

/** Ask the user to pick one of several actions in a modal dialog. Resolves to the chosen value, or null (Esc / Cancel). */
export function choose(title: string, message: string, options: { value: string; label: string; primary?: boolean }[]): Promise<string | null> {
  return new Promise((resolve) => {
    let picked: string | null = null;
    const dlg = h('dialog.ask-text#chooseDialog',
      h('div.ask-body', h('h3', title), h('div.small', message)),
      h('div.ask-actions', h('button', { type: 'button', onclick: () => dlg.close() }, 'Cancel'),
        ...options.map((o) => h(o.primary ? 'button.primary' : 'button', { type: 'button', 'data-choice': o.value, onclick: () => { picked = o.value; dlg.close(); } }, o.label)))) as HTMLDialogElement;
    document.body.appendChild(dlg);
    dlg.addEventListener('close', () => { dlg.remove(); resolve(picked); });
    dlg.showModal();
  });
}
