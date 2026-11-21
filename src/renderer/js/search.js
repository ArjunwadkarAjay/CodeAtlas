/* Code Atlas renderer — search box with keyboard navigation. */
(function () {
  'use strict';
  const CA = (window.CA = window.CA || {});
  const { h } = CA;

  function init(getModel, onPick) {
    const input = CA.$('#search');
    const box = CA.$('#searchResults');
    let items = [];
    let active = 0;

    const close = () => { box.hidden = true; };
    const draw = () => {
      box.textContent = '';
      if (!items.length) { close(); return; }
      items.forEach((n, i) => {
        const el = h('div.item', { onmousedown: (e) => { e.preventDefault(); pick(i); } },
          h('span.kind-tag', h('span.dot', { style: { background: CA.palette.kind(n.kind) } }), n.kind),
          h('div', { style: { minWidth: 0, flex: 1 } },
            h('div', h('b', n.name), n.status ? h('span.status-tag.status-' + n.status, n.status) : null),
            h('div.path', n.id),
            n.doc && n.doc.summary ? h('div.doc', CA.short(n.doc.summary, 110)) : null));
        if (i === active) el.classList.add('active');
        box.appendChild(el);
      });
      box.hidden = false;
    };
    const pick = (i) => {
      const n = items[i];
      if (!n) return;
      close();
      input.blur();
      onPick(n.id);
    };
    const run = CA.debounce(() => {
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
      if ((e.key === '/' || (e.key === 'k' && (e.metaKey || e.ctrlKey))) && document.activeElement !== input && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) {
        input.focus(); input.select(); e.preventDefault();
      }
    });
  }

  CA.search = { init };
})();
