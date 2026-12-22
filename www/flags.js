(function () {
  'use strict';

  const KEY = 'tlw_flagged_words_v1';

  function load() {
    try {
      const r = JSON.parse(localStorage.getItem(KEY) || '[]');
      return Array.isArray(r) ? r : [];
    } catch (e) {
      return [];
    }
  }

  function save(list) {
    try { localStorage.setItem(KEY, JSON.stringify(list)); } catch (e) {}
  }

  function findIdx(list, word) {
    const k = String(word || '').trim().toLowerCase();
    return list.findIndex(function (x) {
      return String(x.word || '').trim().toLowerCase() === k;
    });
  }

  function toggle(word) {
    const w = String(word || '').trim();
    if (!w) return;
    const list = load();
    const i = findIdx(list, w);
    if (i !== -1) {
      if (confirm('Remove flag from "' + w + '"?')) {
        list.splice(i, 1);
        save(list);
        refresh();
      }
      return;
    }
    const note = prompt('Flag "' + w + '" to edit later.\nOptional note (e.g. awkward definition, wrong example):', '');
    if (note === null) return;
    list.unshift({
      word: w,
      note: String(note || '').trim(),
      date: new Date().toISOString().slice(0, 10)
    });
    save(list);
    refresh();
  }

  function styleBtn(b, on) {
    b.textContent = on ? '\u2691 Flagged' : '\u2690 Flag word';
    b.style.cssText =
      'display:inline-flex;align-items:center;gap:4px;margin:6px 0 8px;padding:5px 11px;' +
      'font-size:12px;font-weight:600;border-radius:999px;cursor:pointer;line-height:1.2;' +
      (on
        ? 'background:rgba(245,158,11,0.2);color:#fbbf24;border:1px solid rgba(245,158,11,0.55);'
        : 'background:rgba(255,255,255,0.06);color:#cbd5e1;border:1px solid rgba(255,255,255,0.18);');
  }

  function addButtons() {
    const list = load();
    document.querySelectorAll('.w,.word').forEach(function (el) {
      const w = (el.textContent || '').trim();
      if (!w || w.length > 40 || !/^[A-Za-z]/.test(w) || el.closest('.slot,.slots') || (function(c){return !c || (!c.querySelector('.pos') ? c.textContent.indexOf('Meaning') === -1 : false);})(el.closest('.card,#tlw-rev-box') || el.parentElement) || el.parentElement.textContent.indexOf('Tap below to check') !== -1) return;
      let b = el.nextElementSibling;
      if (!b || !b.classList || !b.classList.contains('tlw-flag-btn')) {
        b = document.createElement('button');
        b.type = 'button';
        b.className = 'tlw-flag-btn';
        b.addEventListener('click', function (e) {
          e.preventDefault();
          e.stopPropagation();
          toggle(b.getAttribute('data-word'));
        });
        el.insertAdjacentElement('afterend', b);
      }
      b.setAttribute('data-word', w);
      styleBtn(b, findIdx(list, w) !== -1);
    });
  }

  function renderSettings() {
    const anchor = document.querySelector('[data-a="enablepush"]');
    if (!anchor || !anchor.parentElement) return;
    let box = document.getElementById('tlw-flagged-section');
    if (!box) {
      box = document.createElement('div');
      box.id = 'tlw-flagged-section';
      box.style.cssText =
        'margin-top:18px;padding:14px;border-radius:14px;' +
        'background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.12);';
      anchor.parentElement.appendChild(box);
    }

    const list = load();
    box.innerHTML = '';

    const h = document.createElement('h3');
    h.textContent = 'Flagged Words (' + list.length + ')';
    h.style.cssText = 'margin:0 0 6px;font-size:16px;';
    box.appendChild(h);

    const p = document.createElement('p');
    p.className = 'small muted';
    p.style.cssText = 'margin:0 0 10px;';
    p.textContent = list.length
      ? 'Words you flagged to edit later. Copy this list anytime to review and update definitions.'
      : 'No flagged words yet. Tap "Flag word" on any definition to mark it for later.';
    box.appendChild(p);

    if (!list.length) return;

    const ul = document.createElement('div');
    ul.style.cssText = 'display:flex;flex-direction:column;gap:6px;margin-bottom:10px;max-height:220px;overflow-y:auto;';
    list.forEach(function (it) {
      const row = document.createElement('div');
      row.style.cssText =
        'display:flex;align-items:center;justify-content:space-between;gap:8px;' +
        'padding:7px 10px;border-radius:10px;background:rgba(255,255,255,0.05);';

      const left = document.createElement('div');
      left.style.cssText = 'min-width:0;flex:1;';
      const wEl = document.createElement('div');
      wEl.style.cssText = 'font-weight:700;font-size:14px;';
      wEl.textContent = it.word;
      left.appendChild(wEl);

      if (it.note) {
        const nEl = document.createElement('div');
        nEl.className = 'small muted';
        nEl.style.cssText = 'font-size:12px;word-break:break-word;';
        nEl.textContent = it.note;
        left.appendChild(nEl);
      }

      const rm = document.createElement('button');
      rm.type = 'button';
      rm.textContent = '\u00D7';
      rm.title = 'Remove flag';
      rm.style.cssText =
        'background:transparent;border:1px solid rgba(255,255,255,0.2);color:#cbd5e1;' +
        'border-radius:8px;padding:2px 8px;cursor:pointer;font-size:14px;';
      rm.addEventListener('click', function () {
        const cur = load();
        const idx = findIdx(cur, it.word);
        if (idx !== -1) {
          cur.splice(idx, 1);
          save(cur);
          refresh();
        }
      });

      row.appendChild(left);
      row.appendChild(rm);
      ul.appendChild(row);
    });
    box.appendChild(ul);

    const acts = document.createElement('div');
    acts.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap;';

    const cp = document.createElement('button');
    cp.type = 'button';
    cp.className = 'btn blue sm';
    cp.textContent = 'Copy Flagged List';
    cp.addEventListener('click', function () {
      const cur = load();
      const txt = 'Flagged words (The Last Word):\n' + cur.map(function (it) {
        return '- ' + it.word + (it.date ? ' (' + it.date + ')' : '') + (it.note ? ': ' + it.note : '');
      }).join('\n');
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(txt).then(function () {
          alert('Copied ' + cur.length + ' flagged word(s) to your clipboard!');
        }).catch(function () {
          prompt('Copy your flagged words:', txt);
        });
      } else {
        prompt('Copy your flagged words:', txt);
      }
    });

    const clr = document.createElement('button');
    clr.type = 'button';
    clr.className = 'btn ghost sm';
    clr.textContent = 'Clear All';
    clr.addEventListener('click', function () {
      if (confirm('Clear all ' + load().length + ' flagged words on this phone?')) {
        save([]);
        refresh();
      }
    });

    acts.appendChild(cp);
    acts.appendChild(clr);
    box.appendChild(acts);
  }

  let queued = false;
  function refresh() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(function () {
      queued = false;
      addButtons();
      renderSettings();
    });
  }

  function start() {
    refresh();
    new MutationObserver(refresh).observe(document.body, { childList: true, subtree: true });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})();