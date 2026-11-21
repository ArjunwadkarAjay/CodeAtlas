/* Code Atlas renderer — small DOM / text helpers (window.CA). */
(function () {
  'use strict';
  const CA = (window.CA = window.CA || {});

  CA.$ = (sel, root) => (root || document).querySelector(sel);
  CA.$$ = (sel, root) => [...(root || document).querySelectorAll(sel)];

  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  CA.esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ESC[c]);

  /** h('div.cls#id', {attr}, ...children) — tiny element builder. */
  CA.h = function h(tag, attrs, ...kids) {
    const m = /^([a-z0-9]+)?((?:[.#][\w-]+)*)$/i.exec(tag) || [];
    const el = document.createElement(m[1] || 'div');
    for (const part of (m[2] || '').match(/[.#][\w-]+/g) || []) {
      if (part[0] === '.') el.classList.add(part.slice(1)); else el.id = part.slice(1);
    }
    if (attrs && (typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) { kids.unshift(attrs); attrs = null; }
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k === 'html') el.innerHTML = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    const add = (k) => {
      if (k == null || k === false) return;
      if (Array.isArray(k)) k.forEach(add);
      else el.appendChild(k instanceof Node ? k : document.createTextNode(String(k)));
    };
    kids.forEach(add);
    return el;
  };

  CA.debounce = (fn, ms) => {
    let t = null;
    return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  };

  CA.plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

  CA.short = (s, n) => (s && s.length > n ? s.slice(0, n - 1) + '…' : s || '');

  /** Minimal, safe Markdown (escape first, then format). */
  CA.md = function md(src) {
    if (!src) return '';
    const text = String(src).replace(/\r\n/g, '\n');
    const blocks = [];
    // fenced code
    const withoutCode = text.replace(/```(\w*)\n([\s\S]*?)```/g, (_m, lang, code) => {
      blocks.push(`<pre><code class="lang-${CA.esc(lang)}">${CA.esc(code.replace(/\n$/, ''))}</code></pre>`);
      return `\u0000${blocks.length - 1}\u0000`;
    });
    const inline = (s) => CA.esc(s)
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>')
      .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>');
    const out = [];
    let list = null;
    const flush = () => { if (list) { out.push(`<${list.t}>${list.items.map((i) => `<li>${inline(i)}</li>`).join('')}</${list.t}>`); list = null; } };
    let para = [];
    const flushPara = () => { if (para.length) { out.push(`<p>${inline(para.join(' '))}</p>`); para = []; } };
    for (const line of withoutCode.split('\n')) {
      let m;
      if (/^\u0000\d+\u0000$/.test(line.trim())) { flushPara(); flush(); out.push(blocks[+line.trim().slice(1, -1)]); continue; }
      if ((m = /^(#{1,6})\s+(.*)$/.exec(line))) { flushPara(); flush(); out.push(`<h3>${inline(m[2])}</h3>`); continue; }
      if ((m = /^\s*[-*+]\s+(.*)$/.exec(line))) { flushPara(); if (!list || list.t !== 'ul') { flush(); list = { t: 'ul', items: [] }; } list.items.push(m[1]); continue; }
      if ((m = /^\s*\d+[.)]\s+(.*)$/.exec(line))) { flushPara(); if (!list || list.t !== 'ol') { flush(); list = { t: 'ol', items: [] }; } list.items.push(m[1]); continue; }
      if (!line.trim()) { flushPara(); flush(); continue; }
      flush();
      para.push(line.trim());
    }
    flushPara(); flush();
    return out.join('\n');
  };

  /** Render a unified diff with add/del colouring. */
  CA.diffHtml = (diff) => String(diff || '').split('\n').map((l) => {
    const cls = l.startsWith('+') && !l.startsWith('+++') ? 'add' : l.startsWith('-') && !l.startsWith('---') ? 'del' : l.startsWith('@@') ? 'hunk' : '';
    return `<span class="${cls}">${CA.esc(l) || ' '}</span>`;
  }).join('');

  let toastTimer = null;
  CA.toast = (msg, kind, ms) => {
    const t = CA.$('#toast');
    t.textContent = msg;
    t.className = 'toast' + (kind === 'error' ? ' error' : '');
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, ms || (kind === 'error' ? 7000 : 3500));
  };

  CA.css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
})();
