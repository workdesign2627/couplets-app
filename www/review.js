(function () {
  'use strict';

  const APP_KEY = 'The Last Word-prototype-v1';
  const POS = { n: 'noun', v: 'verb', a: 'adjective', r: 'adverb' };
  let wordsCache = null;
  let reviewState = null;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function loadApp() {
    try {
      const raw = localStorage.getItem(APP_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }

  function activeProfile(app) {
    if (!app || !Array.isArray(app.profiles)) return null;
    return app.profiles[app.active] || app.profiles[0] || null;
  }

  async function getWords() {
    if (wordsCache) return wordsCache;
    const res = await fetch('words.json');
    wordsCache = await res.json();
    return wordsCache;
  }

  function speakWord(text) {
    if (!text) return;
    const C = window.Capacitor;
    const tts = C && typeof C.isNativePlatform === 'function' && C.isNativePlatform()
      ? ((C.Plugins && C.Plugins.TextToSpeech) || (typeof C.registerPlugin === 'function' ? C.registerPlugin('TextToSpeech') : null))
      : null;
    if (tts) {
      tts.speak({ text: text, lang: 'en-US', rate: 0.92 }).catch(function () { speakWeb(text); });
      return;
    }
    speakWeb(text);
  }

  function speakWeb(text) {
    if (typeof window.speechSynthesis === 'undefined') return;
    try {
      if (speechSynthesis.speaking || speechSynthesis.pending) speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'en-US';
      u.rate = 0.92;
      speechSynthesis.speak(u);
    } catch (e) {}
  }

  function ensureUI() {
    if (document.getElementById('tlw-rev-modal')) return;
    const style = document.createElement('style');
    style.textContent =
      '.slot.done{cursor:pointer}' +
      '.slot.done:active{transform:scale(.97)}' +
      '#tlw-rev-modal{position:fixed;inset:0;z-index:65;background:rgba(15,10,25,.65);display:none;align-items:center;justify-content:center;padding:16px}' +
      '#tlw-rev-modal.open{display:flex}' +
      '#tlw-rev-box{width:100%;max-width:440px;max-height:90vh;overflow:auto;background:var(--paper,#fff);color:var(--ink,#1d1630);border-radius:20px;padding:20px;border:1px solid var(--line,#e9e4f0);box-shadow:0 20px 50px rgba(0,0,0,.45)}' +
      '.tlw-rev-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:12px}';
    document.head.appendChild(style);

    const modal = document.createElement('div');
    modal.id = 'tlw-rev-modal';
    modal.innerHTML = '<div id="tlw-rev-box"></div>';
    modal.addEventListener('click', function (e) {
      if (e.target === modal) closeModal();
    });
    document.body.appendChild(modal);
  }

  function showModal(html) {
    ensureUI();
    document.getElementById('tlw-rev-box').innerHTML = html;
    document.getElementById('tlw-rev-modal').classList.add('open');
  }

  function closeModal() {
    const modal = document.getElementById('tlw-rev-modal');
    if (modal) modal.classList.remove('open');
  }

  function formatWordCard(r) {
    const F = window.CoupletsEngine.F;
    const word = r[F.word] || '';
    const pos = POS[r[F.pos]] || r[F.pos] || '';
    const def = r[F.def] || '';
    const ex = F.ex != null ? (r[F.ex] || '') : '';
    const syn = F.syn != null ? (r[F.syn] || '') : '';
    return '<h2 class="w" style="font-size:32px;margin:4px 0">' + esc(word) + '</h2>' +
      (pos ? '<div class="pos" style="margin-bottom:10px">' + esc(pos) + '</div>' : '') +
      '<p style="font-size:17px;margin:8px 0">' + esc(def) + '</p>' +
      (ex ? '<p class="note" style="margin:10px 0">' + esc(ex) + '</p>' : '') +
      (syn ? '<p class="small muted"><b>Similar to:</b> ' + esc(syn) + '</p>' : '');
  }

  async function showSingleWord(wordText) {
    const DB = await getWords();
    const F = window.CoupletsEngine.F;
    const target = wordText.trim().toLowerCase();
    const r = DB.find(function (row) { return row && String(row[F.word] || '').toLowerCase() === target; });
    if (!r) return;
    showModal(
      '<div class="tlw-rev-head"><span class="pill">Today\'s word</span><button class="btn ghost sm" id="tlw-rx">Close</button></div>' +
      formatWordCard(r) +
      '<button class="btn blue sm" style="margin-top:12px;width:100%" id="tlw-rsay">Hear word</button>'
    );
    document.getElementById('tlw-rx').onclick = closeModal;
    document.getElementById('tlw-rsay').onclick = function () { speakWord(r[F.word]); };
  }

  function estimateWordDay(id, w, p, todayDay) {
    if (p.today && p.today.day === todayDay && Array.isArray(p.today.newDone) && p.today.newDone.indexOf(id) !== -1) {
      return todayDay;
    }
    if (w.added != null) return w.added;
    if (w.first != null) return w.first;
    if (w.last != null) return w.last;
    if (w.seen != null) return w.seen;
    if (w.due != null) {
      const intervals = [0, 1, 3, 7, 30];
      return w.due - (intervals[w.box || 1] || 1);
    }
    return todayDay;
  }

  function collectWords(mode, days) {
    const app = loadApp();
    const p = activeProfile(app);
    if (!p || !p.words) return [];
    const todayDay = window.CoupletsEngine.dayNumber(new Date());
    const minDay = days > 0 ? (todayDay - days + 1) : -999999;
    const out = [];
    for (const k in p.words) {
      const id = Number(k);
      const w = p.words[k];
      if (!w) continue;
      if (mode === 'known') {
        if (w.s === 'known') out.push(id);
      } else {
        const isLearned = (w.s === 'learning' && w.box >= 1) || w.s === 'mastered';
        if (isLearned) {
          const d = estimateWordDay(id, w, p, todayDay);
          if (d >= minDay) out.push(id);
        }
      }
    }
    return out;
  }

  function openReviewPicker() {
    const knownCount = collectWords('known', 0).length;
    const learnedCount = collectWords('learned', 0).length;
    showModal(
      '<div class="tlw-rev-head"><h2>Review Words</h2><button class="btn ghost sm" id="tlw-rx">Close</button></div>' +
      '<p class="small muted">Pick words learned recently, or review words you already knew.</p>' +
      '<label>Learned in the last...</label>' +
      '<div class="wrap" style="margin-top:6px">' +
      '<button class="chip" data-rdays="1">1 day</button>' +
      '<button class="chip" data-rdays="3">3 days</button>' +
      '<button class="chip" data-rdays="7">7 days</button>' +
      '<button class="chip" data-rdays="30">30 days</button>' +
      '<button class="chip" data-rdays="0">All (' + learnedCount + ')</button>' +
      '</div>' +
      '<label for="tlw-custom-days">Or custom number of days</label>' +
      '<div class="row">' +
      '<input type="text" id="tlw-custom-days" inputmode="numeric" placeholder="e.g. 5">' +
      '<button class="btn coral sm" id="tlw-custom-go">Review</button>' +
      '</div>' +
      '<button class="btn blue sm" style="margin-top:14px;width:100%" id="tlw-known-go">Review words I already knew (' + knownCount + ')</button>'
    );
    document.getElementById('tlw-rx').onclick = closeModal;
    document.querySelectorAll('[data-rdays]').forEach(function (b) {
      b.onclick = function () {
        const d = Number(b.getAttribute('data-rdays'));
        startReviewSession('learned', d, d ? ('Learned in last ' + d + (d === 1 ? ' day' : ' days')) : 'All learned words');
      };
    });
    document.getElementById('tlw-custom-go').onclick = function () {
      const d = Math.max(1, parseInt(document.getElementById('tlw-custom-days').value, 10) || 1);
      startReviewSession('learned', d, 'Learned in last ' + d + (d === 1 ? ' day' : ' days'));
    };
    document.getElementById('tlw-known-go').onclick = function () {
      startReviewSession('known', 0, 'Words I already knew');
    };
  }

  async function startReviewSession(mode, days, title) {
    const ids = collectWords(mode, days);
    if (!ids.length) {
      showModal(
        '<div class="tlw-rev-head"><h2>' + esc(title) + '</h2><button class="btn ghost sm" id="tlw-rx">Close</button></div>' +
        '<p class="small muted">No words found in this group yet.</p>' +
        '<button class="btn ghost sm" style="margin-top:10px;width:100%" id="tlw-rback">Pick another group</button>'
      );
      document.getElementById('tlw-rx').onclick = closeModal;
      document.getElementById('tlw-rback').onclick = openReviewPicker;
      return;
    }
    const DB = await getWords();
    reviewState = { title: title, ids: ids, idx: 0, revealed: false, DB: DB };
    renderReviewCard();
  }

  function renderReviewCard() {
    const s = reviewState;
    if (!s) return;
    const F = window.CoupletsEngine.F;
    const r = s.DB[s.ids[s.idx]];
    const body = s.revealed
      ? formatWordCard(r)
      : '<h2 class="w" style="font-size:34px;margin:14px 0;text-align:center">' + esc(r[F.word]) + '</h2>' +
        '<p class="small muted" style="text-align:center">Tap below to check the definition</p>';
    showModal(
      '<div class="tlw-rev-head"><span class="small muted"><b>' + esc(s.title) + '</b> · ' + (s.idx + 1) + '/' + s.ids.length + '</span><button class="btn ghost sm" id="tlw-rx">Close</button></div>' +
      body +
      '<div class="row" style="margin-top:12px">' +
      '<button class="btn ghost sm" id="tlw-rsay">Hear word</button>' +
      (s.revealed ? '' : '<button class="btn coral sm" id="tlw-rshow">Show definition</button>') +
      '</div>' +
      '<div class="row" style="margin-top:10px">' +
      '<button class="btn ghost sm" id="tlw-rprev">Previous</button>' +
      '<button class="btn blue sm" id="tlw-rnext">Next</button>' +
      '</div>' +
      '<button class="link" style="display:block;margin:8px auto 0" id="tlw-rback">Change filter</button>'
    );
    document.getElementById('tlw-rx').onclick = closeModal;
    document.getElementById('tlw-rsay').onclick = function () { speakWord(r[F.word]); };
    const showBtn = document.getElementById('tlw-rshow');
    if (showBtn) showBtn.onclick = function () { s.revealed = true; renderReviewCard(); };
    document.getElementById('tlw-rprev').onclick = function () {
      s.idx = (s.idx - 1 + s.ids.length) % s.ids.length;
      s.revealed = false;
      renderReviewCard();
    };
    document.getElementById('tlw-rnext').onclick = function () {
      s.idx = (s.idx + 1) % s.ids.length;
      s.revealed = false;
      renderReviewCard();
    };
    document.getElementById('tlw-rback').onclick = openReviewPicker;
  }

  document.addEventListener('click', function (e) {
    const slot = e.target && e.target.closest ? e.target.closest('.slot.done') : null;
    if (slot) {
      e.preventDefault();
      showSingleWord(slot.textContent);
      return;
    }
    const revBtn = e.target && e.target.closest ? e.target.closest('[data-a="reviewwords"]') : null;
    if (revBtn) {
      e.preventDefault();
      e.stopImmediatePropagation();
      openReviewPicker();
    }
  }, true);

  window.addEventListener('DOMContentLoaded', ensureUI);
})();