(function () {
  'use strict';

  const SUPABASE_URL = 'https://abfqqrxcxmyzianhvrfc.supabase.co';
  const SUPABASE_KEY = 'sb_publishable_3EimreL7piGk7Z1gG65MAw_9mFJve24';
  const CFG_KEY = 'tlw_live_cfg_v1';
  const APP_KEY = 'The Last Word-prototype-v1';
  const SPRINT_MS = 60000;

  let cfg = loadCfg();
  let wordsCache = null;
  let activeAlertKey = null;
  let activeMatch = null;
  let sprintTimer = null;
  let bypassCapture = false;
  let seenKeys = new Set();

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
          const player = parsed.profiles[parsed.active];
          return window.CoupletsEngine.royalName(player.name, player.gender) || 'Player';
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

  function stopSprintTimer() {
    if (sprintTimer) { clearInterval(sprintTimer); sprintTimer = null; }
  }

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

  function buildDefQuestions(DB, count) {
    const E = window.CoupletsEngine, F = E.F;
    const pickedIds = [], used = new Set();
    while (pickedIds.length < count && used.size < DB.length) {
      const id = Math.floor(Math.random() * DB.length);
      if (!used.has(id) && DB[id] && DB[id][F.word] && DB[id][F.def]) {
        used.add(id); pickedIds.push(id);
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

  function buildSprintQuestions(DB, count) {
    const E = window.CoupletsEngine, F = E.F;
    const pool = [];
    for (let i = 0; i < DB.length; i++) {
      if (DB[i] && DB[i][F.word] && DB[i][F.syn] && DB[i][F.synx]) pool.push(i);
    }
    const picked = [], used = new Set();
    while (picked.length < count && used.size < pool.length) {
      const id = pool[Math.floor(Math.random() * pool.length)];
      if (!used.has(id)) { used.add(id); picked.push(id); }
    }
    return picked.map(function (id) {
      const choices = E.synonymChoices(DB, id, Math.random) || [];
      return {
        word: DB[id][F.word],
        pos: DB[id][F.pos] || '',
        correctIdx: choices.indexOf(DB[id][F.syn]),
        choices: choices
      };
    });
  }

  function buildStoryWords(DB) {
    const F = window.CoupletsEngine.F;
    const out = [], used = new Set();
    while (out.length < 4 && used.size < DB.length) {
      const id = Math.floor(Math.random() * DB.length);
      if (!used.has(id) && DB[id] && DB[id][F.word] && DB[id][F.def]) {
        used.add(id);
        out.push({ word: DB[id][F.word], def: DB[id][F.def] });
      }
    }
    return out;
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

  function modeTitle(mode, count) {
    if (mode === 'sprint') return 'Synonym Sprint (60s)';
    if (mode === 'duel') return 'Couch Duel (10 Rounds)';
    if (mode === 'story') return 'Micro-Story Swap';
    return (count || 5) + '-Word Quiz Duel';
  }

  function ensureUI() {
    if (document.getElementById('tlw-live-modal')) return;
    const style = document.createElement('style');
    style.textContent =
      '#tlw-live-modal{position:fixed;inset:0;z-index:60;background:rgba(15,10,25,.65);display:none;align-items:center;justify-content:center;padding:16px}' +
      '#tlw-live-modal.open{display:flex}' +
      '#tlw-live-box{width:100%;max-width:440px;max-height:90vh;overflow:auto;background:var(--paper,#fff);color:var(--ink,#1d1630);border-radius:20px;padding:20px;border:1px solid var(--line,#e9e4f0);box-shadow:0 20px 50px rgba(0,0,0,.45)}' +
      '.tlw-live-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:12px}' +
      '.tlw-live-opt{display:block;width:100%;text-align:left;padding:12px 14px;margin:8px 0;border-radius:12px;border:2px solid var(--line,#e9e4f0);background:var(--paper2,#fbf9ff);color:var(--ink,#1d1630);font:inherit;font-size:15px;cursor:pointer}' +
      '.tlw-live-opt.right{border-color:#0f9d58;background:rgba(15,157,88,.12)}' +
      '.tlw-live-opt.wrong{border-color:#e5484d;background:rgba(229,72,77,.12)}';
    document.head.appendChild(style);

    const modal = document.createElement('div');
    modal.id = 'tlw-live-modal';
    modal.innerHTML = '<div id="tlw-live-box"></div>';
    document.body.appendChild(modal);
  }

  function showModal(html) {
    ensureUI();
    document.getElementById('tlw-live-box').innerHTML = html;
    document.getElementById('tlw-live-modal').classList.add('open');
  }

  function closeModal() {
    stopSprintTimer();
    const modal = document.getElementById('tlw-live-modal');
    if (modal) modal.classList.remove('open');
  }

  function triggerNativeTile(action) {
    const btn = document.querySelector('[data-a="' + action + '"]');
    if (!btn) return;
    bypassCapture = true;
    btn.click();
    bypassCapture = false;
  }

  const alerts = window.setupLiveAlerts?.(cfg, getRoomCrypto, sbFetch, pollNow);

  function renderPairScreen(nextFn, statusMsg) {
    showModal(
      '<div class="tlw-live-head"><h2>Link Two Phones</h2><button class="btn ghost sm" id="tlw-x">Close</button></div>' +
      '<p class="small muted">Enter the same Couple Room Code on both phones once. Everything is encrypted on your devices using this code.</p>' +
      (statusMsg ? '<p class="note">' + esc(statusMsg) + '</p>' : '') +
      '<label for="tlw-code-in">Couple Room Code</label>' +
      '<input type="text" id="tlw-code-in" placeholder="e.g. 7K9M-4P2X" value="' + esc(cfg.roomCode) + '">' +
      '<div class="row" style="margin-top:12px">' +
      '<button class="btn ghost sm" id="tlw-gen">Make New Code</button>' +
      '<button class="btn blue sm" id="tlw-save-code">Save &amp; Link</button>' +
      '</div>' +
      (cfg.roomCode ? '<button class="btn ghost sm" style="margin-top:10px;width:100%" id="tlw-check-now">Check for Incoming Invite</button><div id="tlw-alerts"></div>' : '')
    );
    document.getElementById('tlw-x').onclick = closeModal;
    document.getElementById('tlw-gen').onclick = function () {
      document.getElementById('tlw-code-in').value = randomCode();
    };
    alerts?.render();
    document.getElementById('tlw-save-code').onclick = async function () {
      const val = document.getElementById('tlw-code-in').value.trim().toUpperCase();
      if (val.length < 4) return;
      if (val !== cfg.roomCode) {
        try { await alerts?.beforeRelink(); }
        catch { renderPairScreen(nextFn, 'Could not disconnect alerts. Check your connection and try again.'); return; }
      }
      cfg.roomCode = val;
      saveCfg();
      seenKeys.clear();
      pollNow(false);
      if (typeof nextFn === 'function') nextFn();
      else renderPairScreen(null, 'Phones linked! Tap any 2-player game to send a live invite.');
    };
    const chk = document.getElementById('tlw-check-now');
    if (chk) chk.onclick = function () { pollNow(true); };
  }

  function requireLink(fn) {
    if (activeMatch) { renderMatch(); return; }
    if (!cfg.roomCode) { renderPairScreen(fn); return; }
    fn();
  }

  function renderSprintChoice() {
    showModal(
      '<div class="tlw-live-head"><h2>Synonym Sprint (60s)</h2><button class="btn ghost sm" id="tlw-x">Close</button></div>' +
      '<p class="small muted">Play solo for practice, or send a live 60-second duel to your partner.</p>' +
      '<div class="row" style="margin-top:14px">' +
      '<button class="btn ghost sm" id="tlw-sp-solo">Play Solo</button>' +
      '<button class="btn coral sm" id="tlw-sp-live">Live 2-Player</button>' +
      '</div>'
    );
    document.getElementById('tlw-x').onclick = closeModal;
    document.getElementById('tlw-sp-solo').onclick = function () {
      closeModal();
      triggerNativeTile('sprint');
    };
    document.getElementById('tlw-sp-live').onclick = function () {
      requireLink(function () { sendChallenge('sprint', 40); });
    };
  }

  async function startStoryCompose() {
    try {
      showModal('<div class="tlw-live-head"><h2>Micro-Story Swap</h2></div><p class="small muted">Picking 4 words...</p>');
      const DB = await getWords();
      const words = buildStoryWords(DB);
      showModal(
        '<div class="tlw-live-head"><h2>Micro-Story Swap</h2><button class="btn ghost sm" id="tlw-x">Cancel</button></div>' +
        '<p class="small muted">Write Sentence 1 using one of these words, then send it to your partner to write Sentence 2:</p>' +
        '<div class="note" style="margin:10px 0">' +
        words.map(function (w) { return '<b>' + esc(w.word) + '</b> — ' + esc(w.def); }).join('<br>') +
        '</div>' +
        '<textarea id="tlw-story-in" rows="3" maxlength="240" placeholder="Write the opening sentence..."></textarea>' +
        '<button class="btn blue sm" style="margin-top:12px;width:100%" id="tlw-story-go">Send Sentence 1</button>'
      );
      document.getElementById('tlw-x').onclick = closeModal;
      document.getElementById('tlw-story-go').onclick = async function () {
        const text = (document.getElementById('tlw-story-in').value || '').trim();
        if (!text) return;
        const challenge = {
          mode: 'story',
          senderName: getPlayerName(),
          words: words,
          turns: [{ by: cfg.deviceId, name: getPlayerName(), text: text }]
        };
        const rc = await getRoomCrypto(cfg.roomCode);
        const payload = await encryptObj(rc.aesKey, challenge);
        const rows = await sbFetch('live_challenges', rc.roomHash, {
          method: 'POST',
          headers: { 'Prefer': 'return=representation' },
          body: JSON.stringify({ room_hash: rc.roomHash, sender_id: cfg.deviceId, status: 'pending', payload: payload })
        });
        const row = rows[0];
        seenKeys.add(row.id + ':1');
        activeMatch = { row: row, challenge: challenge, isSender: true };
        renderMatch();
      };
    } catch (e) {
      showModal('<div class="tlw-live-head"><h2>Micro-Story Swap</h2><button class="btn ghost sm" id="tlw-x">Close</button></div><p class="note">' + esc(e.message) + '</p>');
      document.getElementById('tlw-x').onclick = closeModal;
    }
  }

  async function sendChallenge(mode, count) {
    try {
      showModal('<div class="tlw-live-head"><h2>' + esc(modeTitle(mode, count)) + '</h2></div><p class="small muted">Preparing words...</p>');
      const DB = await getWords();
      const questions = mode === 'sprint' ? buildSprintQuestions(DB, count) : buildDefQuestions(DB, count);
      const challenge = { mode: mode, senderName: getPlayerName(), count: questions.length, questions: questions };
      const rc = await getRoomCrypto(cfg.roomCode);
      const payload = await encryptObj(rc.aesKey, challenge);
      const rows = await sbFetch('live_challenges', rc.roomHash, {
        method: 'POST',
        headers: { 'Prefer': 'return=representation' },
        body: JSON.stringify({ room_hash: rc.roomHash, sender_id: cfg.deviceId, status: 'pending', payload: payload })
      });
      const row = rows[0];
      seenKeys.add(row.id + ':pending');
      activeMatch = {
        row: row, challenge: challenge, isSender: true,
        idx: 0, score: 0, streak: 0, best: 0, right: 0, startMs: 0, endMs: 0, answered: false, myDone: false
      };
      renderMatch();
    } catch (e) {
      showModal('<div class="tlw-live-head"><h2>Could Not Send</h2><button class="btn ghost sm" id="tlw-x">Close</button></div><p class="note">' + esc(e.message) + '</p>');
      document.getElementById('tlw-x').onclick = closeModal;
    }
  }

  function showIncomingAlert(row, challenge, alertKey) {
    activeAlertKey = alertKey;
    playChime();
    const isStory = challenge.mode === 'story';
    const sub = isStory
      ? '<b>' + esc(challenge.senderName) + '</b> sent a <b>Micro-Story Swap</b> turn (' + challenge.turns.length + '/4).'
      : '<b>' + esc(challenge.senderName) + '</b> challenged you to <b>' + esc(modeTitle(challenge.mode, challenge.count)) + '</b>.';
    showModal(
      '<div class="tlw-live-head"><h2>' + (isStory ? 'Your Story Turn!' : 'Incoming Challenge!') + '</h2></div>' +
      '<p>' + sub + '</p>' +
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
      activeAlertKey = null;
      closeModal();
    };
    document.getElementById('tlw-acc').onclick = async function () {
      try {
        const rc = await getRoomCrypto(cfg.roomCode);
        let updated = row;
        if (row.status === 'pending') {
          const rows = await sbFetch('live_challenges?id=eq.' + row.id, rc.roomHash, {
            method: 'PATCH',
            headers: { 'Prefer': 'return=representation' },
            body: JSON.stringify({ status: 'accepted', updated_at: new Date().toISOString() })
          });
          if (rows && rows[0]) updated = rows[0];
        }
        activeAlertKey = null;
        activeMatch = {
          row: updated, challenge: challenge, isSender: row.sender_id === cfg.deviceId,
          idx: 0, score: 0, streak: 0, best: 0, right: 0,
          startMs: Date.now(), endMs: Date.now() + SPRINT_MS, answered: false, myDone: false
        };
        renderMatch();
      } catch (e) {
        closeModal();
      }
    };
  }

  async function finishMyTurn() {
    stopSprintTimer();
    const m = activeMatch;
    if (!m || m.myDone) return;
    m.myDone = true;
    const elapsedSec = Math.max(1, Math.round((Date.now() - m.startMs) / 1000));
    const myRes = {
      name: getPlayerName(),
      score: m.score,
      right: m.right,
      best: m.best,
      total: m.challenge.questions.length,
      sec: m.challenge.mode === 'sprint' ? 60 : elapsedSec
    };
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

  function renderStoryMatch(m) {
    const c = m.challenge;
    const turns = c.turns || [];
    const lastTurn = turns[turns.length - 1];
    const myTurn = turns.length < 4 && (!lastTurn || lastTurn.by !== cfg.deviceId);
    const wordsHtml = '<div class="note" style="margin:8px 0">' +
      c.words.map(function (w) { return '<b>' + esc(w.word) + '</b> — ' + esc(w.def); }).join('<br>') +
      '</div>';
    const storyHtml = turns.map(function (t, i) {
      return '<p style="margin:8px 0"><b>' + (i + 1) + '. ' + esc(t.name) + ':</b> ' + esc(t.text) + '</p>';
    }).join('');

    if (turns.length >= 4) {
      showModal(
        '<div class="tlw-live-head"><h2>Story Complete!</h2><button class="btn ghost sm" id="tlw-done">Close</button></div>' +
        wordsHtml + storyHtml
      );
      document.getElementById('tlw-done').onclick = function () { activeMatch = null; closeModal(); };
      return;
    }

    if (!myTurn) {
      showModal(
        '<div class="tlw-live-head"><h2>Micro-Story Swap (' + turns.length + '/4)</h2><button class="btn ghost sm" id="tlw-leave">Close</button></div>' +
        wordsHtml + storyHtml +
        '<p class="note">Waiting for your partner to add Sentence ' + (turns.length + 1) + '...</p>'
      );
      document.getElementById('tlw-leave').onclick = closeModal;
      return;
    }

    showModal(
      '<div class="tlw-live-head"><h2>Your Turn (Sentence ' + (turns.length + 1) + ' of 4)</h2><button class="btn ghost sm" id="tlw-leave">Close</button></div>' +
      wordsHtml + storyHtml +
      '<textarea id="tlw-story-next" rows="3" maxlength="240" placeholder="Add Sentence ' + (turns.length + 1) + '..."></textarea>' +
      '<button class="btn coral sm" style="margin-top:10px;width:100%" id="tlw-story-send">Send Sentence ' + (turns.length + 1) + '</button>'
    );
    document.getElementById('tlw-leave').onclick = closeModal;
    document.getElementById('tlw-story-send').onclick = async function () {
      const text = (document.getElementById('tlw-story-next').value || '').trim();
      if (!text) return;
      c.turns.push({ by: cfg.deviceId, name: getPlayerName(), text: text });
      const rc = await getRoomCrypto(cfg.roomCode);
      const payload = await encryptObj(rc.aesKey, c);
      const status = c.turns.length >= 4 ? 'finished' : 'accepted';
      const rows = await sbFetch('live_challenges?id=eq.' + m.row.id, rc.roomHash, {
        method: 'PATCH',
        headers: { 'Prefer': 'return=representation' },
        body: JSON.stringify({ status: status, payload: payload, updated_at: new Date().toISOString() })
      });
      if (rows && rows[0]) m.row = rows[0];
      seenKeys.add(m.row.id + ':' + c.turns.length);
      renderMatch();
    };
  }

  async function renderMatch() {
    const m = activeMatch;
    if (!m) return;

    if (m.row.status === 'declined') {
      stopSprintTimer();
      showModal(
        '<div class="tlw-live-head"><h2>Challenge Declined</h2><button class="btn ghost sm" id="tlw-done">Close</button></div>' +
        '<p>Maybe next time! Tap any game tile whenever you are both ready.</p>'
      );
      document.getElementById('tlw-done').onclick = function () { activeMatch = null; closeModal(); };
      return;
    }

    if (m.challenge.mode === 'story') { renderStoryMatch(m); return; }

    if (m.isSender && m.row.status === 'pending') {
      showModal(
        '<div class="tlw-live-head"><h2>Waiting for Partner...</h2><button class="btn ghost sm" id="tlw-leave">Close</button></div>' +
        '<p class="small">Sent <b>' + esc(modeTitle(m.challenge.mode, m.challenge.count)) + '</b>! As soon as your partner taps <b>Accept</b>, you both play the exact same round.</p>' +
        '<button class="btn ghost sm" style="margin-top:10px;width:100%" id="tlw-cancel-ch">Cancel Challenge</button>'
      );
      document.getElementById('tlw-leave').onclick = closeModal;
      document.getElementById('tlw-cancel-ch').onclick = async function () {
        try {
          const rc = await getRoomCrypto(cfg.roomCode);
          await sbFetch('live_challenges?id=eq.' + m.row.id, rc.roomHash, {
            method: 'PATCH', body: JSON.stringify({ status: 'declined' })
          });
        } catch (e) {}
        activeMatch = null;
        closeModal();
      };
      return;
    }

    if (m.startMs === 0) { m.startMs = Date.now(); m.endMs = Date.now() + SPRINT_MS; }

    if (m.myDone) {
      const rc = await getRoomCrypto(cfg.roomCode);
      const sRes = m.row.sender_result ? await decryptObj(rc.aesKey, m.row.sender_result) : null;
      const rRes = m.row.receiver_result ? await decryptObj(rc.aesKey, m.row.receiver_result) : null;
      const isSprint = m.challenge.mode === 'sprint';
      let html = '<div class="tlw-live-head"><h2>' + esc(modeTitle(m.challenge.mode, m.challenge.count)) + '</h2><button class="btn ghost sm" id="tlw-done">Close</button></div>';
      if (sRes && rRes) {
        let winner = 'It is a tie!';
        if (sRes.score > rRes.score || (sRes.score === rRes.score && sRes.sec < rRes.sec)) winner = sRes.name + ' wins!';
        else if (rRes.score > sRes.score || (rRes.score === sRes.score && rRes.sec < sRes.sec)) winner = rRes.name + ' wins!';
        html += '<p style="font-size:20px;font-weight:700">' + esc(winner) + '</p><p class="note">' +
          '<b>' + esc(sRes.name) + ':</b> ' + (isSprint ? sRes.score + ' pts (' + sRes.right + ' right)' : sRes.score + '/' + sRes.total + ' in ' + sRes.sec + 's') + '<br>' +
          '<b>' + esc(rRes.name) + ':</b> ' + (isSprint ? rRes.score + ' pts (' + rRes.right + ' right)' : rRes.score + '/' + rRes.total + ' in ' + rRes.sec + 's') + '</p>';
      } else {
        const mine = sRes || rRes;
        html += '<p>You scored <b>' + (isSprint ? mine.score + ' pts (' + mine.right + ' right)' : mine.score + '/' + mine.total + ' in ' + mine.sec + 's') + '</b>.</p>' +
          '<p class="small muted">Waiting for your partner to finish...</p>';
      }
      showModal(html);
      document.getElementById('tlw-done').onclick = function () { activeMatch = null; closeModal(); };
      return;
    }

    const isSprint = m.challenge.mode === 'sprint';
    const q = m.challenge.questions[m.idx];
    const leftSec = Math.max(0, Math.ceil((m.endMs - Date.now()) / 1000));
    let optsHtml = '';
    q.choices.forEach(function (ch, i) {
      optsHtml += '<button class="tlw-live-opt" data-idx="' + i + '">' + esc(ch) + '</button>';
    });
    showModal(
      '<div class="tlw-live-head"><span class="small muted">' +
      (isSprint ? '<b id="tlw-sleft">' + leftSec + 's</b> · ' + m.score + ' pts · streak ' + m.streak : 'Round ' + (m.idx + 1) + '/' + m.challenge.questions.length + ' · Score ' + m.score) +
      '</span><button class="btn ghost sm" id="tlw-hide">Minimize</button></div>' +
      (isSprint ? '<div class="timer"><i id="tlw-sbar" style="width:' + Math.max(0, 100 * (m.endMs - Date.now()) / SPRINT_MS) + '%"></i></div>' : '') +
      '<h2 class="w" style="font-size:30px;margin:6px 0">' + esc(q.word) + '</h2>' +
      (q.pos ? '<div class="pos" style="margin-bottom:10px">' + esc(q.pos) + '</div>' : '') +
      optsHtml
    );

    if (isSprint && !sprintTimer) {
      sprintTimer = setInterval(function () {
        if (!activeMatch || activeMatch.myDone) { stopSprintTimer(); return; }
        const ms = activeMatch.endMs - Date.now();
        const sl = document.getElementById('tlw-sleft'), sb = document.getElementById('tlw-sbar');
        if (sl) sl.textContent = Math.max(0, Math.ceil(ms / 1000)) + 's';
        if (sb) sb.style.width = Math.max(0, 100 * ms / SPRINT_MS) + '%';
        if (ms <= 0) finishMyTurn();
      }, 250);
    }

    document.getElementById('tlw-hide').onclick = closeModal;
    document.querySelectorAll('.tlw-live-opt').forEach(function (btn) {
      btn.onclick = function () {
        if (m.answered) return;
        m.answered = true;
        const pick = Number(btn.getAttribute('data-idx'));
        if (pick === q.correctIdx) {
          m.right++;
          if (isSprint) {
            m.score += window.CoupletsEngine.sprintPoints(m.streak);
            m.streak++;
            if (m.streak > m.best) m.best = m.streak;
          } else {
            m.score++;
          }
          btn.classList.add('right');
        } else {
          m.streak = 0;
          btn.classList.add('wrong');
          const rightBtn = document.querySelector('.tlw-live-opt[data-idx="' + q.correctIdx + '"]');
          if (rightBtn) rightBtn.classList.add('right');
        }
        setTimeout(function () {
          m.idx++;
          m.answered = false;
          if (m.idx >= m.challenge.questions.length) finishMyTurn();
          else renderMatch();
        }, isSprint ? 350 : 650);
      };
    });
  }

  async function pollNow(manual) {
    if (!cfg.roomCode) return;
    try {
      const rc = await getRoomCrypto(cfg.roomCode);
      const rows = await sbFetch('live_challenges?room_hash=eq.' + rc.roomHash + '&order=created_at.desc&limit=5', rc.roomHash);
      if (!rows || !rows.length) {
        if (manual) renderPairScreen(null, 'No incoming invites yet.');
        return;
      }
      const latest = rows[0];
      const challenge = await decryptObj(rc.aesKey, latest.payload);

      if (activeMatch && activeMatch.row.id === latest.id) {
        const changed = latest.status !== activeMatch.row.status ||
          latest.sender_result !== activeMatch.row.sender_result ||
          latest.receiver_result !== activeMatch.row.receiver_result ||
          latest.payload !== activeMatch.row.payload;
        activeMatch.row = latest;
        activeMatch.challenge = challenge;
        if (changed) renderMatch();
        return;
      }

      const ageMs = Date.now() - new Date(latest.created_at).getTime();
      if (challenge.mode === 'story' && latest.status !== 'declined' && latest.status !== 'finished') {
        const turns = challenge.turns || [];
        const lastTurn = turns[turns.length - 1];
        const key = latest.id + ':' + turns.length;
        if (turns.length < 4 && lastTurn && lastTurn.by !== cfg.deviceId && ageMs < 60 * 60 * 1000 && activeAlertKey !== key && !seenKeys.has(key)) {
          seenKeys.add(key);
          showIncomingAlert(latest, challenge, key);
          return;
        }
      } else if (latest.status === 'pending' && latest.sender_id !== cfg.deviceId && ageMs < 30 * 60 * 1000) {
        const key = latest.id + ':pending';
        if (activeAlertKey !== key && !seenKeys.has(key)) {
          seenKeys.add(key);
          showIncomingAlert(latest, challenge, key);
          return;
        }
      }
      if (manual) renderPairScreen(null, 'No new incoming invites.');
    } catch (e) {
      if (manual) renderPairScreen(null, 'Check failed: ' + e.message);
    }
  }

  // Intercept Home screen game tiles cleanly without duplicating buttons
  document.addEventListener('click', function (e) {
    if (bypassCapture) return;
    const btn = e.target && e.target.closest ? e.target.closest('[data-a]') : null;
    if (!btn) return;
    const action = btn.getAttribute('data-a');
    if (action === 'challenge') {
      e.preventDefault(); e.stopImmediatePropagation();
      requireLink(function () { sendChallenge('quiz', 5); });
    } else if (action === 'duel') {
      e.preventDefault(); e.stopImmediatePropagation();
      requireLink(function () { sendChallenge('duel', 10); });
    } else if (action === 'sprint') {
      e.preventDefault(); e.stopImmediatePropagation();
      renderSprintChoice();
    } else if (action === 'story') {
      e.preventDefault(); e.stopImmediatePropagation();
      requireLink(startStoryCompose);
    } else if (action === 'linkphones') {
      e.preventDefault(); e.stopImmediatePropagation();
      renderPairScreen();
    }
  }, true);

  window.addEventListener('DOMContentLoaded', function () {
    ensureUI();
    pollNow(false);
    setInterval(function () { pollNow(false); }, 4000);
  });
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) pollNow(false);
  });
})();
