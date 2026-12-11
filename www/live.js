(function () {
  'use strict';

  const SUPABASE_URL = 'https://abfqqrxcxmyzianhvrfc.supabase.co';
  const SUPABASE_KEY = 'sb_publishable_3EimreL7piGk7Z1gG65MAw_9mFJve24';
  const CFG_KEY = 'tlw_live_cfg_v1';
  const APP_KEY = 'The Last Word-prototype-v1';

  let cfg = loadCfg();
  let wordsCache = null;
  let activeAlertId = null;
  let activeMatch = null;
  let seenIds = new Set();

  function loadCfg() {
    try {
      const raw = localStorage.getItem(CFG_KEY);
      if (raw) return JSON.parse(raw);
    } catch (e) {}
    return {
      deviceId: (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now()),
      roomCode: ''
    };
  }

  function saveCfg() {
    localStorage.setItem(CFG_KEY, JSON.stringify(cfg));
  }

  function getPlayerName() {
    try {
      const raw = localStorage.getItem(APP_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.profiles) && parsed.profiles[parsed.active]) {
          return parsed.profiles[parsed.active].name || 'Player';
        }
      }
    } catch (e) {}
    return 'Player';
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // Gentle 2-note chime via Web Audio API (100% offline, no external audio files)
  function playChime() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const ctx = new AC();
      [523.25, 659.25].forEach(function (freq, i) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.001, ctx.currentTime + i * 0.14);
        gain.gain.exponentialRampToValueAtTime(0.18, ctx.currentTime + i * 0.14 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.14 + 0.35);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(ctx.currentTime + i * 0.14);
        osc.stop(ctx.currentTime + i * 0.14 + 0.36);
      });
    } catch (e) {}
  }

  // Derive 64-char room_hash (for Supabase RLS) and AES-GCM key (for on-device encryption)
  async function getRoomCrypto(code) {
    const clean = String(code || '').trim().toUpperCase();
    const enc = new TextEncoder();
    const hashBuf = await crypto.subtle.digest('SHA-256', enc.encode('tlw-room:' + clean));
    const roomHash = Array.from(new Uint8Array(hashBuf)).map(function (b) {
      return b.toString(16).padStart(2, '0');
    }).join('');
    const keyBuf = await crypto.subtle.digest('SHA-256', enc.encode('tlw-aes:' + clean));
    const aesKey = await crypto.subtle.importKey('raw', keyBuf, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    return { roomHash: roomHash, aesKey: aesKey };
  }

  async function encryptObj(aesKey, obj) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = new TextEncoder().encode(JSON.stringify(obj));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, aesKey, data);
    const combined = new Uint8Array(iv.length + ct.byteLength);
    combined.set(iv, 0);
    combined.set(new Uint8Array(ct), iv.length);
    let bin = '';
    for (let i = 0; i < combined.length; i++) bin += String.fromCharCode(combined[i]);
    return btoa(bin);
  }

  async function decryptObj(aesKey, b64) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const iv = bytes.slice(0, 12);
    const ct = bytes.slice(12);
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv }, aesKey, ct);
    return JSON.parse(new TextDecoder().decode(pt));
  }

  async function sbFetch(path, roomHash, options) {
    const opts = options || {};
    const headers = Object.assign({
      'apikey': SUPABASE_KEY,
      'Authorization': 'Bearer ' + SUPABASE_KEY,
      'Content-Type': 'application/json',
      'x-room-hash': roomHash
    }, opts.headers || {});
    const res = await fetch(SUPABASE_URL + '/rest/v1/' + path, Object.assign({}, opts, { headers: headers }));
    if (!res.ok) {
      const txt = await res.text();
      throw new Error('Supabase ' + res.status + ': ' + txt);
    }
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  }

  async function getWords() {
    if (wordsCache) return wordsCache;
    const res = await fetch('words.json');
    wordsCache = await res.json();
    return wordsCache;
  }

  function buildChallengeQuestions(DB, count) {
    const E = window.CoupletsEngine;
    const F = E.F;
    const pickedIds = [];
    const used = new Set();
    while (pickedIds.length < count && used.size < DB.length) {
      const id = Math.floor(Math.random() * DB.length);
      if (!used.has(id) && DB[id] && DB[id][F.word] && DB[id][F.def]) {
        used.add(id);
        pickedIds.push(id);
      }
    }
    return pickedIds.map(function (id) {
      const choiceIds = E.definitionChoices(DB, id, Math.random);
      return {
        word: DB[id][F.word],
        pos: DB[id][F.pos] || '',
        correctIdx: choiceIds.indexOf(id),
        choices: choiceIds.map(function (cid) { return DB[cid][F.def]; })
      };
    });
  }

  function randomCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let out = '';
    for (let i = 0; i < 8; i++) {
      if (i === 4) out += '-';
      out += chars[Math.floor(Math.random() * chars.length)];
    }
    return out;
  }

  function ensureUI() {
    if (document.getElementById('tlw-live-fab')) return;

    const style = document.createElement('style');
    style.textContent =
      '#tlw-live-fab{position:fixed;right:16px;bottom:calc(18px + env(safe-area-inset-bottom,0px));z-index:40;display:flex;align-items:center;gap:8px;padding:10px 16px;border-radius:999px;border:2px solid var(--ink,#1d1630);background:var(--blue,#3346ff);color:#fff;font:700 15px/1 inherit;box-shadow:0 10px 24px -8px rgba(0,0,0,.45);cursor:pointer}' +
      '#tlw-live-fab .dot{width:9px;height:9px;border-radius:50%;background:#0f9d58;border:2px solid #fff}' +
      '#tlw-live-modal{position:fixed;inset:0;z-index:60;background:rgba(15,10,25,.65);display:none;align-items:center;justify-content:center;padding:16px}' +
      '#tlw-live-modal.open{display:flex}' +
      '#tlw-live-box{width:100%;max-width:440px;max-height:90vh;overflow:auto;background:var(--paper,#fff);color:var(--ink,#1d1630);border-radius:20px;padding:20px;border:1px solid var(--line,#e9e4f0);box-shadow:0 20px 50px rgba(0,0,0,.45)}' +
      '.tlw-live-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:12px}' +
      '.tlw-live-opt{display:block;width:100%;text-align:left;padding:12px 14px;margin:8px 0;border-radius:12px;border:2px solid var(--line,#e9e4f0);background:var(--paper2,#fbf9ff);color:var(--ink,#1d1630);font:inherit;font-size:15px;cursor:pointer}' +
      '.tlw-live-opt.right{border-color:#0f9d58;background:rgba(15,157,88,.12)}' +
      '.tlw-live-opt.wrong{border-color:#e5484d;background:rgba(229,72,77,.12)}';
    document.head.appendChild(style);

    const fab = document.createElement('button');
    fab.id = 'tlw-live-fab';
    fab.type = 'button';
    fab.innerHTML = '<span class="dot"></span><span>Live Play</span>';
    fab.addEventListener('click', openHub);
    document.body.appendChild(fab);

    const modal = document.createElement('div');
    modal.id = 'tlw-live-modal';
    modal.innerHTML = '<div id="tlw-live-box"></div>';
    document.body.appendChild(modal);
  }

  function showModal(html) {
    ensureUI();
    const modal = document.getElementById('tlw-live-modal');
    const box = document.getElementById('tlw-live-box');
    box.innerHTML = html;
    modal.classList.add('open');
  }

  function closeModal() {
    const modal = document.getElementById('tlw-live-modal');
    if (modal) modal.classList.remove('open');
  }

  function openHub() {
    if (activeMatch) { renderMatch(); return; }
    if (!cfg.roomCode) { renderPairScreen(); return; }
    renderSendScreen();
  }

  function renderPairScreen() {
    showModal(
      '<div class="tlw-live-head"><h2>Link Two Phones</h2><button class="btn ghost sm" id="tlw-x">Close</button></div>' +
      '<p class="small muted">Enter the same Couple Room Code on both your Android phone and iPhone. Challenges are encrypted on your phones using this code.</p>' +
      '<label for="tlw-code-in">Couple Room Code</label>' +
      '<input type="text" id="tlw-code-in" placeholder="e.g. 7K9M-4P2X" value="' + esc(cfg.roomCode) + '">' +
      '<div class="row" style="margin-top:12px">' +
      '<button class="btn ghost sm" id="tlw-gen">Make New Code</button>' +
      '<button class="btn blue sm" id="tlw-save-code">Save &amp; Link</button>' +
      '</div>'
    );
    document.getElementById('tlw-x').onclick = closeModal;
    document.getElementById('tlw-gen').onclick = function () {
      document.getElementById('tlw-code-in').value = randomCode();
    };
    document.getElementById('tlw-save-code').onclick = function () {
      const val = document.getElementById('tlw-code-in').value.trim().toUpperCase();
      if (val.length < 4) return;
      cfg.roomCode = val;
      saveCfg();
      seenIds.clear();
      pollNow(false);
      renderSendScreen();
    };
  }

  function renderSendScreen(statusMsg) {
    showModal(
      '<div class="tlw-live-head"><h2>Live 2-Player Challenge</h2><button class="btn ghost sm" id="tlw-x">Close</button></div>' +
      '<p class="small muted">Linked room: <b>' + esc(cfg.roomCode) + '</b> (<button class="link" id="tlw-change-code">change</button>)</p>' +
      '<p class="small">Send a live vocabulary round to your partner. Their app will alert them with <b>Accept / Decline</b>, and both phones compare scores when finished.</p>' +
      (statusMsg ? '<p class="note">' + esc(statusMsg) + '</p>' : '') +
      '<div class="row" style="margin-top:14px">' +
      '<button class="btn coral sm" id="tlw-send-5">Send 5-Word Challenge</button>' +
      '<button class="btn blue sm" id="tlw-send-10">Send 10-Word Challenge</button>' +
      '</div>' +
      '<button class="btn ghost sm" style="margin-top:10px;width:100%" id="tlw-check-now">Check for Incoming Challenge</button>'
    );
    document.getElementById('tlw-x').onclick = closeModal;
    document.getElementById('tlw-change-code').onclick = renderPairScreen;
    document.getElementById('tlw-send-5').onclick = function () { sendChallenge(5); };
    document.getElementById('tlw-send-10').onclick = function () { sendChallenge(10); };
    document.getElementById('tlw-check-now').onclick = function () { pollNow(true); };
  }

  async function sendChallenge(count) {
    try {
      renderSendScreen('Preparing ' + count + ' words...');
      const DB = await getWords();
      const questions = buildChallengeQuestions(DB, count);
      const challenge = {
        senderName: getPlayerName(),
        count: count,
        questions: questions
      };
      const rc = await getRoomCrypto(cfg.roomCode);
      const payload = await encryptObj(rc.aesKey, challenge);
      const rows = await sbFetch('live_challenges', rc.roomHash, {
        method: 'POST',
        headers: { 'Prefer': 'return=representation' },
        body: JSON.stringify({
          room_hash: rc.roomHash,
          sender_id: cfg.deviceId,
          status: 'pending',
          payload: payload
        })
      });
      const row = rows[0];
      seenIds.add(row.id);
      activeMatch = {
        row: row,
        challenge: challenge,
        isSender: true,
        idx: 0,
        score: 0,
        startMs: 0,
        answered: false,
        myDone: false
      };
      renderMatch();
    } catch (e) {
      renderSendScreen('Could not send: ' + e.message);
    }
  }

  function showIncomingAlert(row, challenge) {
    activeAlertId = row.id;
    playChime();
    showModal(
      '<div class="tlw-live-head"><h2>Incoming Challenge!</h2></div>' +
      '<p><b>' + esc(challenge.senderName) + '</b> challenged you to a <b>' + esc(challenge.count) + '-word</b> live round.</p>' +
      '<div class="row" style="margin-top:16px">' +
      '<button class="btn ghost sm" id="tlw-dec">Decline</button>' +
      '<button class="btn coral sm" id="tlw-acc">Accept &amp; Play</button>' +
      '</div>'
    );
    document.getElementById('tlw-dec').onclick = async function () {
      try {
        const rc = await getRoomCrypto(cfg.roomCode);
        await sbFetch('live_challenges?id=eq.' + row.id, rc.roomHash, {
          method: 'PATCH',
          body: JSON.stringify({ status: 'declined', updated_at: new Date().toISOString() })
        });
      } catch (e) {}
      activeAlertId = null;
      closeModal();
    };
    document.getElementById('tlw-acc').onclick = async function () {
      try {
        const rc = await getRoomCrypto(cfg.roomCode);
        const rows = await sbFetch('live_challenges?id=eq.' + row.id, rc.roomHash, {
          method: 'PATCH',
          headers: { 'Prefer': 'return=representation' },
          body: JSON.stringify({ status: 'accepted', updated_at: new Date().toISOString() })
        });
        activeAlertId = null;
        activeMatch = {
          row: rows[0] || row,
          challenge: challenge,
          isSender: false,
          idx: 0,
          score: 0,
          startMs: Date.now(),
          answered: false,
          myDone: false
        };
        renderMatch();
      } catch (e) {
        renderSendScreen('Could not accept: ' + e.message);
      }
    };
  }

  async function finishMyTurn() {
    const m = activeMatch;
    m.myDone = true;
    const elapsedSec = Math.max(1, Math.round((Date.now() - m.startMs) / 1000));
    const myRes = { name: getPlayerName(), score: m.score, total: m.challenge.questions.length, sec: elapsedSec };
    try {
      const rc = await getRoomCrypto(cfg.roomCode);
      const encRes = await encryptObj(rc.aesKey, myRes);
      const patch = m.isSender
        ? { sender_result: encRes, updated_at: new Date().toISOString() }
        : { receiver_result: encRes, updated_at: new Date().toISOString() };
      const rows = await sbFetch('live_challenges?id=eq.' + m.row.id, rc.roomHash, {
        method: 'PATCH',
        headers: { 'Prefer': 'return=representation' },
        body: JSON.stringify(patch)
      });
      if (rows && rows[0]) m.row = rows[0];
    } catch (e) {}
    renderMatch();
  }

  async function renderMatch() {
    const m = activeMatch;
    if (!m) return;

    if (m.isSender && m.row.status === 'pending') {
      showModal(
        '<div class="tlw-live-head"><h2>Waiting for Partner...</h2><button class="btn ghost sm" id="tlw-leave">Close</button></div>' +
        '<p class="small">Challenge sent! As soon as your partner taps <b>Accept</b>, you can both play the exact same ' + esc(m.challenge.count) + ' words.</p>' +
        '<button class="btn ghost sm" style="margin-top:10px;width:100%" id="tlw-cancel-ch">Cancel Challenge</button>'
      );
      document.getElementById('tlw-leave').onclick = closeModal;
      document.getElementById('tlw-cancel-ch').onclick = async function () {
        try {
          const rc = await getRoomCrypto(cfg.roomCode);
          await sbFetch('live_challenges?id=eq.' + m.row.id, rc.roomHash, {
            method: 'PATCH',
            body: JSON.stringify({ status: 'declined' })
          });
        } catch (e) {}
        activeMatch = null;
        closeModal();
      };
      return;
    }

    if (m.row.status === 'declined') {
      showModal(
        '<div class="tlw-live-head"><h2>Challenge Declined</h2><button class="btn ghost sm" id="tlw-done">Close</button></div>' +
        '<p>Maybe next time! You can send another challenge whenever you are both ready.</p>'
      );
      document.getElementById('tlw-done').onclick = function () { activeMatch = null; closeModal(); };
      return;
    }

    if (m.startMs === 0) m.startMs = Date.now();

    if (m.myDone) {
      const rc = await getRoomCrypto(cfg.roomCode);
      const sRes = m.row.sender_result ? await decryptObj(rc.aesKey, m.row.sender_result) : null;
      const rRes = m.row.receiver_result ? await decryptObj(rc.aesKey, m.row.receiver_result) : null;
      let html = '<div class="tlw-live-head"><h2>Live Match Results</h2><button class="btn ghost sm" id="tlw-done">Close</button></div>';
      if (sRes && rRes) {
        let winner = 'It is a tie!';
        if (sRes.score > rRes.score || (sRes.score === rRes.score && sRes.sec < rRes.sec)) winner = sRes.name + ' wins!';
        else if (rRes.score > sRes.score || (rRes.score === rRes.score && rRes.sec < sRes.sec)) winner = rRes.name + ' wins!';
        html += '<p style="font-size:20px;font-weight:700">' + esc(winner) + '</p>' +
          '<p class="note"><b>' + esc(sRes.name) + ':</b> ' + sRes.score + '/' + sRes.total + ' in ' + sRes.sec + 's<br>' +
          '<b>' + esc(rRes.name) + ':</b> ' + rRes.score + '/' + rRes.total + ' in ' + rRes.sec + 's</p>';
      } else {
        const mine = sRes || rRes;
        html += '<p>You scored <b>' + mine.score + '/' + mine.total + '</b> in ' + mine.sec + 's.</p>' +
          '<p class="small muted">Waiting for your partner to finish their round...</p>';
      }
      html += '<button class="btn blue sm" style="margin-top:12px;width:100%" id="tlw-again">New Challenge</button>';
      showModal(html);
      document.getElementById('tlw-done').onclick = function () { activeMatch = null; closeModal(); };
      document.getElementById('tlw-again').onclick = function () { activeMatch = null; renderSendScreen(); };
      return;
    }

    const q = m.challenge.questions[m.idx];
    let optsHtml = '';
    q.choices.forEach(function (ch, i) {
      optsHtml += '<button class="tlw-live-opt" data-idx="' + i + '">' + esc(ch) + '</button>';
    });
    showModal(
      '<div class="tlw-live-head"><span class="small muted">Word ' + (m.idx + 1) + ' of ' + m.challenge.questions.length + ' · Score ' + m.score + '</span><button class="btn ghost sm" id="tlw-hide">Minimize</button></div>' +
      '<h2 class="w" style="font-size:30px;margin:6px 0">' + esc(q.word) + '</h2>' +
      (q.pos ? '<div class="pos" style="margin-bottom:10px">' + esc(q.pos) + '</div>' : '') +
      optsHtml
    );
    document.getElementById('tlw-hide').onclick = closeModal;
    document.querySelectorAll('.tlw-live-opt').forEach(function (btn) {
      btn.onclick = function () {
        if (m.answered) return;
        m.answered = true;
        const pick = Number(btn.getAttribute('data-idx'));
        if (pick === q.correctIdx) {
          m.score++;
          btn.classList.add('right');
        } else {
          btn.classList.add('wrong');
          const rightBtn = document.querySelector('.tlw-live-opt[data-idx="' + q.correctIdx + '"]');
          if (rightBtn) rightBtn.classList.add('right');
        }
        setTimeout(function () {
          m.idx++;
          m.answered = false;
          if (m.idx >= m.challenge.questions.length) finishMyTurn();
          else renderMatch();
        }, 700);
      };
    });
  }

  async function pollNow(manual) {
    if (!cfg.roomCode) return;
    try {
      const rc = await getRoomCrypto(cfg.roomCode);
      const rows = await sbFetch('live_challenges?room_hash=eq.' + rc.roomHash + '&order=created_at.desc&limit=5', rc.roomHash);
      if (!rows || !rows.length) {
        if (manual) renderSendScreen('No incoming challenges yet.');
        return;
      }
      const latest = rows[0];

      if (activeMatch && activeMatch.row.id === latest.id) {
        const changed = latest.status !== activeMatch.row.status ||
          latest.sender_result !== activeMatch.row.sender_result ||
          latest.receiver_result !== activeMatch.row.receiver_result;
        activeMatch.row = latest;
        if (changed) renderMatch();
        return;
      }

      const ageMs = Date.now() - new Date(latest.created_at).getTime();
      if (latest.status === 'pending' && latest.sender_id !== cfg.deviceId && ageMs < 30 * 60 * 1000 && activeAlertId !== latest.id && !seenIds.has(latest.id)) {
        seenIds.add(latest.id);
        const challenge = await decryptObj(rc.aesKey, latest.payload);
        showIncomingAlert(latest, challenge);
        return;
      }
      if (manual) renderSendScreen('No new incoming challenges.');
    } catch (e) {
      if (manual) renderSendScreen('Check failed: ' + e.message);
    }
  }

  window.addEventListener('DOMContentLoaded', function () {
    ensureUI();
    pollNow(false);
    setInterval(function () { pollNow(false); }, 4000);
  });
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) pollNow(false);
  });
})();