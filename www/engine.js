/*
 * Couplets game engine: pure logic, no DOM, no network.
 * Runs in the browser (window.CoupletsEngine) and in Node (module.exports) for tests.
 *
 * Word record (array): [id, word, pos, definition, sentence, cloze, clozeAnswer, synonymB1,
 *                       synonymDistractors "a|b|c", definitionDistractorIds [6], family "a|b",
 *                       antonym, say, tier, connotation]
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CoupletsEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var F = { id: 0, word: 1, pos: 2, def: 3, sent: 4, cloze: 5, ans: 6, syn: 7, synx: 8, dx: 9, fam: 10, ant: 11, say: 12, tier: 13, cn: 14 };
  var NEXT_DAYS = { 1: 3, 2: 7, 3: 30 };   // box you leave -> days until the next review
  var FIRST_REVIEW = 1;                    // a new word comes back the next day
  var KEEP_FRESH = 90;                     // mastered words return every 90 days
  var SPOT_DAYS = 21;                      // one spot check for Known words
  var REVIEW_CAP = 25;                     // learning and mastered reviews a day
  var SPOT_CAP = 5;                        // spot checks of Known words a day (on top of the cap)
  var T = { up: 30, cap: 480, down: 200 }; // difficulty pointer steps (tuned in test_engine.js)
  var DB_SIZE = 10000;

  // ------------------------------------------------------------ helpers
  function rngFrom(seed) {               // small deterministic PRNG (mulberry32)
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function hashStr(s) {                  // FNV-1a 32-bit
    var h = 0x811c9dc5;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return h >>> 0;
  }
  function shuffle(arr, rng) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(rng() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; }
    return a;
  }
  // A day starts at 4 a.m. local time, so a late-night session counts for the day it began.
  function dayNumber(date) {
    var d = new Date(date.getTime() - 4 * 3600 * 1000);
    return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000);
  }
  function tierOfIndex(i) { return 1 + Math.min(4, Math.floor(i / 2000)); }

  // ------------------------------------------------------------ profiles
  function royalName(name, gender) {
    if (!name) return '';
    if (gender === 'male') return 'Prince ' + name;
    if (gender === 'female') return 'Princess ' + name;
    return name;
  }

  function validGender(gender) { return gender === '' || gender === 'male' || gender === 'female'; }

  function newProfile(name, color, goal, gender) {
    return {
      id: 'p' + hashStr(name + ':' + Date.now() + ':' + Math.random()).toString(36),
      name: name, color: color || 'coral', goal: goal || 3,
      gender: validGender(gender) ? gender : '',
      pointer: 1500, upStreak: 0,
      words: {},              // id -> {s:'known'|'learning'|'mastered', box, due, spot, learnedOn, misses}
      history: {},            // day -> [firstTryRight, total] for reviews
      streak: { count: 0, lastDay: null, freezes: 0, best: 0 },
      today: null,            // the session in progress
      points: 0, daysPlayed: 0,
      missions: {},           // day -> {id, status}
      hardMode: false
    };
  }

  function stats(p, today) {
    var known = 0, learned = 0, mastered = 0, learning = 0;
    for (var k in p.words) {
      var w = p.words[k];
      if (w.s === 'known') known++;
      else if (w.s === 'mastered') { mastered++; learned++; }
      else if (w.s === 'learning' && w.box >= 1) { learning++; learned++; }
    }
    var ok = 0, tot = 0;
    for (var d in p.history) {
      if (today - Number(d) < 30) { ok += p.history[d][0]; tot += p.history[d][1]; }
    }
    return {
      known: known, learned: learned, mastered: mastered, learning: learning,
      total: known + learned, retention: tot ? Math.round(100 * ok / tot) : null, reviews30: tot,
      due: dueList(p, today).length
    };
  }

  function dueList(p, today) {
    var out = [];
    for (var k in p.words) {
      var w = p.words[k];
      if ((w.s === 'learning' && w.box >= 1) || w.s === 'mastered') {
        if (w.due != null && w.due <= today) out.push([Number(k), w.due]);
      } else if (w.s === 'known' && w.spot != null && w.spot <= today) {
        out.push([Number(k), w.spot]);
      }
    }
    out.sort(function (a, b) { return a[1] - b[1] || a[0] - b[0]; });
    return out.map(function (x) { return x[0]; });
  }

  function highestTier(p) {
    var byTier = [0, 0, 0, 0, 0, 0];
    for (var k in p.words) if (p.words[k].s !== 'known') byTier[tierOfIndex(Number(k))]++;
    var t = tierOfIndex(p.pointer);
    for (var i = 5; i > t; i--) if (byTier[i] >= 100) return i;
    return t;
  }

  // ------------------------------------------------------------ difficulty pointer
  function onKnown(p) {
    var step = Math.min(T.up * Math.pow(2, p.upStreak), T.cap);
    p.pointer = Math.min(DB_SIZE - 1, p.pointer + step);
    p.upStreak++;
  }
  function onUnknown(p) {
    p.pointer = Math.max(0, p.pointer - T.down);
    p.upStreak = 0;
  }
  function pickNew(p, dbSize, rng, exclude) {
    var widths = [120, 240, 480, 960, 2000, DB_SIZE];
    for (var wi = 0; wi < widths.length; wi++) {
      var lo = Math.max(0, p.pointer - widths[wi]), hi = Math.min(dbSize - 1, p.pointer + widths[wi]);
      var pool = [];
      for (var i = lo; i <= hi; i++) if (!p.words[i] && !(exclude && exclude[i])) pool.push(i);
      if (pool.length) return pool[Math.floor(rng() * pool.length)];
    }
    return null;
  }

  // ------------------------------------------------------------ the daily session
  function startSession(p, today) {
    if (p.today && p.today.day === today) return p.today;
    if (p.today && !p.today.complete) {
      // an unfinished earlier day: words already taught come back today instead of being lost
      p.today.newDone.forEach(function (id) {
        var w = p.words[id];
        if (w && w.s === 'learning' && !(w.box >= 1)) p.words[id] = { s: 'learning', box: 1, due: today, learnedOn: p.today.day, misses: 0 };
      });
    }
    var all = dueList(p, today);
    var rev = all.filter(function (id) { return p.words[id].s !== 'known'; }).slice(0, REVIEW_CAP);
    var spot = all.filter(function (id) { return p.words[id].s === 'known'; }).slice(0, SPOT_CAP);
    var due = rev.concat(spot).sort(function (a, b) { return a - b; });
    var r0 = rngFrom(hashStr(p.id + ':mix:' + today));
    p.today = {
      day: today, goal: p.goal, phase: 'cards',
      reviews: shuffle(due, r0).map(function (id) { return { id: id, kind: p.words[id].s === 'known' ? 'spot' : 'review' }; }),
      newDone: [], knownToday: [], refreshed: [], seen: {}, shown: 0, current: null,
      quiz: null, quizPos: 0,
      res: { reviewsOk: 0, reviewsTotal: 0, quizFirst: 0, quizTotal: 0, newKnown: 0 },
      complete: false
    };
    return p.today;
  }

  function nextCard(p, s, dbSize, rng) {
    if (s.current) return s.current;
    var needNew = s.newDone.length < s.goal;
    if (!needNew && !s.reviews.length) return null;
    var takeReview = s.reviews.length && (!needNew || s.shown % 2 === 0);
    var card = null;
    if (takeReview) card = s.reviews.shift();
    else {
      var id = pickNew(p, dbSize, rng, s.seen);
      if (id == null) { if (s.reviews.length) card = s.reviews.shift(); else return null; }
      else card = { id: id, kind: 'new' };
    }
    s.seen[card.id] = 1;
    s.shown++;
    s.current = card;
    return card;
  }

  // outcome: 'known' (I know it + right definition) or 'unknown'. Returns 'next' or 'lesson'.
  function answerCard(p, s, outcome) {
    var c = s.current, today = s.day, w = p.words[c.id];
    if (c.kind === 'new') {
      if (outcome === 'known') {
        // half of Known words, picked at random, get one spot check later (guessing 1 in 4 can't inflate Known much)
        var spotIt = (hashStr(p.id + ':spot:' + c.id) & 1) === 0;
        p.words[c.id] = { s: 'known', spot: spotIt ? today + SPOT_DAYS : null, since: today };
        s.knownToday.push(c.id); s.res.newKnown++;
        onKnown(p);
        s.current = null;
        return 'next';
      }
      onUnknown(p);
      c.lesson = 'new';
      return 'lesson';
    }
    logReview(p, s, outcome === 'known');
    if (c.kind === 'spot') {
      if (outcome === 'known') { w.spot = null; s.current = null; return 'next'; }
      p.words[c.id] = { s: 'learning', box: 1, due: today + 1, learnedOn: today, misses: 1, fromKnown: true };
      s.refreshed.push(c.id);
      c.lesson = 'refresh';
      return 'lesson';
    }
    if (outcome === 'known') {
      if (w.s === 'mastered') { w.fresh = Math.min(365, (w.fresh || KEEP_FRESH) * 2); w.due = today + w.fresh; }
      else if (w.box >= 4) { w.s = 'mastered'; w.box = 5; w.fresh = KEEP_FRESH; w.due = today + KEEP_FRESH; w.masteredOn = today; }
      else { w.due = today + NEXT_DAYS[w.box]; w.box++; }
      s.current = null;
      return 'next';
    }
    w.misses = (w.misses || 0) + 1;
    if (w.s === 'mastered') { w.s = 'learning'; w.box = 3; w.due = today + 7; w.fresh = null; }
    else { w.box = 1; w.due = today + 1; }
    s.refreshed.push(c.id);
    c.lesson = 'refresh';
    return 'lesson';
  }

  function logReview(p, s, ok) {
    var h = p.history[s.day] || (p.history[s.day] = [0, 0]);
    h[1]++; if (ok) h[0]++;
    s.res.reviewsTotal++; if (ok) s.res.reviewsOk++;
  }

  function finishLesson(p, s) {
    var c = s.current;
    if (c.lesson === 'new') {
      p.words[c.id] = { s: 'learning', box: 0, due: null, learnedOn: s.day, misses: 0 };
      s.newDone.push(c.id);
    }
    s.current = null;
  }

  function buildQuiz(p, s, rng) {
    var ids = s.newDone.slice(0, s.goal);
    var used = {}; ids.forEach(function (i) { used[i] = 1; });
    var earlier = [];
    s.refreshed.forEach(function (i) { if (!used[i] && earlier.indexOf(i) < 0) earlier.push(i); });
    var pool = [];
    for (var k in p.words) {
      var w = p.words[k], id = Number(k);
      if (!used[id] && earlier.indexOf(id) < 0 && ((w.s === 'learning' && w.box >= 1) || w.s === 'mastered')) pool.push([id, w.box, w.due]);
    }
    pool.sort(function (a, b) { return a[1] - b[1] || a[2] - b[2]; });
    pool.forEach(function (x) { earlier.push(x[0]); });
    var picks = earlier.slice(0, 2);
    var topUp = s.knownToday.filter(function (i) { return !used[i]; });
    while (picks.length < 2 && topUp.length) picks.push(topUp.shift());
    var items = ids.map(function (i) { return { id: i, isNew: true, first: null }; })
      .concat(picks.map(function (i) { return { id: i, isNew: false, first: null }; }));
    s.quiz = shuffle(items, rng);
    s.quizPos = 0;
    s.phase = 'quiz';
    return s.quiz;
  }

  // Records an answer to the quiz item at quizPos. A wrong answer sends the item to the end of the queue.
  function answerQuiz(s, correct) {
    var it = s.quiz[s.quizPos];
    if (it.first === null) { it.first = correct; s.res.quizTotal++; if (correct) s.res.quizFirst++; }
    if (!correct) s.quiz.push({ id: it.id, isNew: it.isNew, first: false, retry: true });
    s.quizPos++;
    return s.quizPos >= s.quiz.length;
  }

  function finishSession(p, s) {
    var today = s.day;
    var firstById = {};
    s.quiz.forEach(function (it) { if (!it.retry) firstById[it.id] = it.first; });
    s.newDone.forEach(function (id) {
      p.words[id] = { s: 'learning', box: 1, due: today + FIRST_REVIEW, learnedOn: today, misses: firstById[id] === false ? 1 : 0 };
    });
    s.quiz.forEach(function (it) {
      if (it.retry || it.isNew || it.first !== false) return;
      var w = p.words[it.id];
      if (!w) return;
      if (w.s === 'known') w.spot = today + 1;
      else { w.s = 'learning'; w.box = 1; w.due = today + 1; w.misses = (w.misses || 0) + 1; }
    });
    var st = p.streak;
    if (st.lastDay !== today) {
      if (st.lastDay === today - 1) st.count++;
      else if (st.lastDay === today - 2 && st.freezes > 0) { st.freezes--; st.count++; }
      else st.count = 1;
      st.lastDay = today;
      if (st.count % 7 === 0 && st.freezes < 2) st.freezes++;
      st.best = Math.max(st.best || 0, st.count);
      p.daysPlayed++;
    }
    s.phase = 'done';
    s.complete = true;
    return s.res;
  }

  // ------------------------------------------------------------ question builders
  function definitionChoices(db, id, rng) {
    var dx = shuffle(db[id][F.dx], rng).slice(0, 3);
    return shuffle([id].concat(dx), rng);
  }
  function synonymChoices(db, id, rng) {
    var r = db[id];
    if (!r[F.syn]) return null;
    return shuffle([r[F.syn]].concat(r[F.synx].split('|')), rng);
  }
  function needsHint(text) { return (text.match(/[A-Za-z']+/g) || []).length <= 5; }
  // ------------------------------------------------------------ couple features
  function learnedIds(p) {
    var out = [];
    for (var k in p.words) { var w = p.words[k]; if ((w.s === 'learning' && w.box >= 1) || w.s === 'mastered') out.push(Number(k)); }
    return out;
  }
  // ------------------------------------------------------------ Synonym Sprint & Micro-Story Swap
  // Points for a right answer in Synonym Sprint: 10, plus 2 for every answer in a row, at most +10.
  function sprintPoints(streak) { return 10 + Math.min(streak * 2, 10); }
  // Sprint words: only words with an everyday (B1 or below) synonym. The couple's learned words and
  // this player's known words come first, in random order; then words near the player's level.
  function sprintPool(db, profiles, p, rng, min) {
    var seen = {}, mine = [], near = [];
    function add(list, id) { if (!seen[id] && db[id] && db[id][F.syn]) { seen[id] = true; list.push(id); } }
    profiles.forEach(function (q) { learnedIds(q).forEach(function (id) { add(mine, id); }); });
    for (var k in p.words) if (p.words[k].s === 'known') add(mine, Number(k));
    var lo = Math.max(0, p.pointer - 800), hi = Math.min(db.length - 1, p.pointer + 800);
    for (var tries = 0; mine.length + near.length < min && tries < 20000; tries++) add(near, lo + Math.floor(rng() * (hi - lo + 1)));
    return shuffle(mine, rng).concat(shuffle(near, rng));
  }
  // Four words for Micro-Story Swap: picked from the couple's 12 most recently learned words, avoiding
  // the last deal when there are enough; topped up with words near the player's level.
  function storyWords(db, profiles, p, rng, previous) {
    var recent = [], seen = {}, pool = [], prev = {};
    profiles.forEach(function (q) { learnedIds(q).forEach(function (id) { recent.push([id, (q.words[id] && q.words[id].learnedOn) || 0]); }); });
    recent.sort(function (a, b) { return b[1] - a[1] || b[0] - a[0]; });
    recent.forEach(function (x) { if (!seen[x[0]] && pool.length < 12) { seen[x[0]] = true; pool.push(x[0]); } });
    var lo = Math.max(0, p.pointer - 800), hi = Math.min(db.length - 1, p.pointer + 800);
    for (var tries = 0; pool.length < 8 && tries < 1000; tries++) {
      var id = lo + Math.floor(rng() * (hi - lo + 1));
      if (!seen[id]) { seen[id] = true; pool.push(id); }
    }
    (previous || []).forEach(function (i) { prev[i] = true; });
    var fresh = pool.filter(function (i) { return !prev[i]; });
    return shuffle(fresh.length >= 4 ? fresh : pool, rng).slice(0, 4);
  }
  function secretWord(p, today) {
    var m = p.missions[today];
    if (m) return m;
    var ids = learnedIds(p);
    if (!ids.length) return null;
    var soon = ids.filter(function (i) { var w = p.words[i]; return w.due != null && w.due - today <= 3; });
    var pool = soon.length ? soon : ids;
    pool.sort(function (a, b) { return a - b; });
    var id = pool[hashStr(p.id + ':' + today) % pool.length];
    p.missions[today] = { id: id, status: 'open' };
    return p.missions[today];
  }
  // Codes: Crockford base32 of a bit string. Only word numbers and a score travel; no names, no messages.
  var B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  function bitsToCode(bits) {
    while (bits.length % 5) bits += '0';
    var out = '';
    for (var i = 0; i < bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5), 2)];
    return out;
  }
  function codeToBits(code) {
    var bits = '';
    for (var i = 0; i < code.length; i++) {
      var v = B32.indexOf(code[i]);
      if (v < 0) return null;
      bits += ('00000' + v.toString(2)).slice(-5);
    }
    return bits;
  }
  function pad(n, width) { return ('0'.repeat(width) + n.toString(2)).slice(-width); }
  function check8(bits) { return hashStr('cpl:' + bits) & 255; }
  function normalizeCode(text) {
    return String(text || '').toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1').replace(/U/g, 'V');
  }
  function group(code, prefix, sizes) {
    var out = [], i = 0;
    sizes.forEach(function (n) { out.push(code.slice(i, i + n)); i += n; });
    if (i < code.length) out.push(code.slice(i));
    return prefix + '-' + out.join('-');
  }

  // Challenge: version(2) kind(2)=1, count(3), 5 x 14-bit word numbers, checksum(8) = 85 bits -> 17 chars
  function encodeChallenge(ids) {
    var list = ids.slice(0, 5);
    var bits = pad(1, 2) + pad(1, 2) + pad(list.length, 3);
    for (var i = 0; i < 5; i++) bits += pad(list[i] != null ? list[i] : 0, 14);
    bits += pad(check8(bits), 8);
    return group(bitsToCode(bits), 'CPL', [5, 4, 4, 4]);
  }
  function decodeChallenge(text, dbSize) {
    var c = normalizeCode(text).replace(/^CP1/, '');
    if (c.length !== 17) return null;
    var bits = codeToBits(c);
    if (!bits) return null;
    bits = bits.slice(0, 85);
    var body = bits.slice(0, 77), sum = parseInt(bits.slice(77, 85), 2);
    if (check8(body) !== sum || parseInt(body.slice(2, 4), 2) !== 1) return null;
    var n = parseInt(body.slice(4, 7), 2), ids = [];
    for (var i = 0; i < n; i++) {
      var id = parseInt(body.slice(7 + 14 * i, 21 + 14 * i), 2);
      if (id >= (dbSize || DB_SIZE)) return null;
      ids.push(id);
    }
    return ids.length ? { ids: ids } : null;
  }
  // Reply: version(2) kind(2)=2, score(3), out of(3), challenge fingerprint(12), checksum(8) = 30 bits -> 6 chars
  function encodeReply(challengeCode, score, total) {
    var bits = pad(1, 2) + pad(2, 2) + pad(score, 3) + pad(total, 3) + pad(hashStr(normalizeCode(challengeCode)) & 4095, 12);
    bits += pad(check8(bits), 8);
    return group(bitsToCode(bits), 'RE', [3, 3]);
  }
  function decodeReply(text, challengeCode) {
    var c = normalizeCode(text).replace(/^RE/, '');
    if (c.length !== 6) return null;
    var bits = codeToBits(c);
    if (!bits) return null;
    var body = bits.slice(0, 22), sum = parseInt(bits.slice(22, 30), 2);
    if (check8(body) !== sum || parseInt(body.slice(2, 4), 2) !== 2) return null;
    var out = { score: parseInt(body.slice(4, 7), 2), total: parseInt(body.slice(7, 10), 2) };
    if (challengeCode) out.matches = (parseInt(body.slice(10, 22), 2) === (hashStr(normalizeCode(challengeCode)) & 4095));
    return out;
  }

  // ------------------------------------------------------------ checking saved data
  // Every save, backup and restore passes through sanitizeState before the game uses it. It keeps each
  // field the game writes, with its type and range checked, and drops anything else, so a damaged or
  // edited save can't break the game or put markup on screen. A save the game wrote comes back exactly
  // as it went in (test_engine.js checks this on long simulated players); a damaged save is repaired
  // field by field and is never thrown away as a whole.
  // Returns {state, fixes, notes}; {newer: v} for a save made by a newer version; null if nothing is usable.
  var STATE_V = 1;
  var DAY_MAX = 1000000;
  var WORD_FIELDS = {
    known: ['s', 'spot', 'since'],
    learning: ['s', 'box', 'due', 'learnedOn', 'misses', 'fromKnown', 'fresh', 'masteredOn'],
    mastered: ['s', 'box', 'due', 'learnedOn', 'misses', 'fromKnown', 'fresh', 'masteredOn']
  };
  var PROFILE_FIELDS = ['id', 'name', 'gender', 'color', 'goal', 'pointer', 'upStreak', 'words', 'history', 'streak', 'today',
    'points', 'daysPlayed', 'missions', 'hardMode', 'sprintBest', 'lastChallenge', 'countedReplies'];
  var SESSION_FIELDS = ['day', 'goal', 'phase', 'reviews', 'newDone', 'knownToday', 'refreshed', 'seen', 'shown',
    'current', 'quiz', 'quizPos', 'res', 'complete'];
  var RES_FIELDS = ['reviewsOk', 'reviewsTotal', 'quizFirst', 'quizTotal', 'newKnown'];
  var APP_FIELDS = ['v', 'profiles', 'active', 'dayOffset', 'voice', 'voiceURI', 'voiceSlow', 'couplePoints', 'partnerName', 'partnerGender', 'savedAt'];
  var MISSION_STATUS = ['open', 'sneaked', 'caught', 'skipped'];

  function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function isObj(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
  function isInt(v, lo, hi) { return typeof v === 'number' && Math.floor(v) === v && v >= lo && v <= hi; }
  function isDay(v) { return isInt(v, 0, DAY_MAX); }
  function oneOf(v, list) { return typeof v === 'string' && list.indexOf(v) >= 0; }
  function numKey(k, max) { return /^(0|[1-9]\d{0,6})$/.test(k) && Number(k) <= max; }
  function cleanText(v, max) {
    return typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '';
  }
  function Fixer() { this.fixes = 0; this.notes = []; }
  Fixer.prototype.fix = function (what, value) { this.fixes++; if (this.notes.length < 40) this.notes.push(what); return value; };
  Fixer.prototype.extra = function (o, allowed, at) {
    var self = this;
    Object.keys(o).forEach(function (k) { if (allowed.indexOf(k) < 0) self.fix(at + '.' + (k.length > 20 ? k.slice(0, 20) + '…' : k)); });
  };

  function cleanWord(w, at, fx) {
    if (!isObj(w) || !oneOf(w.s, ['known', 'learning', 'mastered'])) return fx.fix(at, null);
    var out = { s: w.s }, learning = w.s === 'learning';
    fx.extra(w, WORD_FIELDS[w.s], at);
    function opt(k, ok) { if (has(w, k)) { if (ok(w[k])) out[k] = w[k]; else fx.fix(at + '.' + k); } }
    if (w.s === 'known') {
      opt('spot', function (v) { return v === null || isDay(v); });
      opt('since', isDay);
      return out;
    }
    out.box = learning ? (isInt(w.box, 0, 4) ? w.box : fx.fix(at + '.box', 1)) : (w.box === 5 ? 5 : fx.fix(at + '.box', 5));
    if (out.box === 0) out.due = (w.due === null || isDay(w.due)) ? w.due : fx.fix(at + '.due', null);
    else out.due = isDay(w.due) ? w.due : fx.fix(at + '.due', 0);       // 0 = due now
    opt('learnedOn', isDay);
    opt('misses', function (v) { return isInt(v, 0, 1e6); });
    opt('fromKnown', function (v) { return v === true; });
    opt('masteredOn', isDay);
    if (learning) opt('fresh', function (v) { return v === null || isInt(v, 1, 3650); });
    else out.fresh = isInt(w.fresh, 1, 3650) ? w.fresh : fx.fix(at + '.fresh', KEEP_FRESH);
    return out;
  }

  function cleanIdList(list, dbSize, at, fx) {
    var out = [];
    list.forEach(function (v) { if (isInt(v, 0, dbSize - 1)) out.push(v); else fx.fix(at); });
    return out;
  }

  // The session in progress. Anything structurally wrong resets today's session (the engine starts a new one);
  // single bad entries are dropped. Cards always point at words that exist, so the game can't crash on them.
  function cleanSession(s, words, dbSize, fx) {
    if (s === null || s === undefined) return null;
    function reset(what) { fx.fix('today.' + what); return null; }
    if (!isObj(s)) return reset('type');
    if (!isDay(s.day) || !isInt(s.goal, 0, 10) || !oneOf(s.phase, ['cards', 'quiz', 'done']) || typeof s.complete !== 'boolean') return reset('head');
    if (!isInt(s.shown, 0, 1e6) || !isInt(s.quizPos, 0, 1e6) || !isObj(s.res) || !isObj(s.seen)) return reset('counts');
    if (!Array.isArray(s.reviews) || !Array.isArray(s.newDone) || !Array.isArray(s.knownToday) || !Array.isArray(s.refreshed)) return reset('lists');
    if (s.quiz !== null && !Array.isArray(s.quiz)) return reset('quiz');
    if (s.current !== null && !isObj(s.current)) return reset('current');
    fx.extra(s, SESSION_FIELDS, 'today');
    var res = {};
    for (var i = 0; i < RES_FIELDS.length; i++) {
      var k = RES_FIELDS[i];
      if (!isInt(s.res[k], 0, 1e6)) return reset('res');
      res[k] = s.res[k];
    }
    fx.extra(s.res, RES_FIELDS, 'today.res');
    function reviewable(id, kind) {
      var w = words[id];
      return !!w && (kind === 'spot' ? w.s === 'known' : (w.s === 'mastered' || (w.s === 'learning' && w.box >= 1)));
    }
    var out = {
      day: s.day, goal: s.goal, phase: s.phase, reviews: [],
      newDone: cleanIdList(s.newDone, dbSize, 'today.newDone', fx),
      knownToday: cleanIdList(s.knownToday, dbSize, 'today.knownToday', fx),
      refreshed: cleanIdList(s.refreshed, dbSize, 'today.refreshed', fx),
      seen: {}, shown: s.shown, current: null, quiz: null, quizPos: s.quizPos, res: res, complete: s.complete
    };
    s.reviews.forEach(function (r) {
      if (isObj(r) && isInt(r.id, 0, dbSize - 1) && oneOf(r.kind, ['review', 'spot']) && reviewable(r.id, r.kind)) {
        fx.extra(r, ['id', 'kind'], 'today.reviews');
        out.reviews.push({ id: r.id, kind: r.kind });
      } else fx.fix('today.reviews');
    });
    Object.keys(s.seen).forEach(function (k) {
      if (numKey(k, dbSize - 1) && s.seen[k] === 1) out.seen[k] = 1; else fx.fix('today.seen');
    });
    var c = s.current;
    if (c) {
      var okCard = isInt(c.id, 0, dbSize - 1) && oneOf(c.kind, ['new', 'review', 'spot']) &&
        (!has(c, 'lesson') || oneOf(c.lesson, ['new', 'refresh'])) &&
        (c.kind === 'new' || c.lesson === 'refresh' || reviewable(c.id, c.kind));
      if (okCard) {
        fx.extra(c, ['id', 'kind', 'lesson'], 'today.current');
        out.current = { id: c.id, kind: c.kind };
        if (has(c, 'lesson')) out.current.lesson = c.lesson;
      } else fx.fix('today.current');
    }
    if (s.quiz) {
      out.quiz = [];
      s.quiz.forEach(function (q) {
        if (isObj(q) && isInt(q.id, 0, dbSize - 1) && typeof q.isNew === 'boolean' && (q.first === null || typeof q.first === 'boolean') &&
            (!has(q, 'retry') || q.retry === true)) {
          fx.extra(q, ['id', 'isNew', 'first', 'retry'], 'today.quiz');
          var item = { id: q.id, isNew: q.isNew, first: q.first };
          if (q.retry) item.retry = true;
          out.quiz.push(item);
        } else fx.fix('today.quiz');
      });
      if (out.quizPos > out.quiz.length) out.quizPos = fx.fix('today.quizPos', out.quiz.length);
    }
    return out;
  }

  function cleanProfile(raw, i, dbSize, fx) {
    var at = 'profiles.' + i;
    if (!isObj(raw)) return fx.fix(at, null);
    fx.extra(raw, PROFILE_FIELDS, at);
    var name = cleanText(raw.name, 20);
    var p = {
      // the id seeds this player's daily card mix, spot checks and secret word: it must survive unchanged
      id: (typeof raw.id === 'string' && /^p[0-9a-z]{1,16}$/.test(raw.id)) ? raw.id : fx.fix(at + '.id', 'p' + hashStr('restored:' + i + ':' + name).toString(36)),
      name: name && name === raw.name ? name : fx.fix(at + '.name', name || 'Player ' + (i + 1)),
      color: oneOf(raw.color, ['coral', 'blue']) ? raw.color : fx.fix(at + '.color', i === 0 ? 'coral' : 'blue'),
      goal: isInt(raw.goal, 1, 10) ? raw.goal : fx.fix(at + '.goal', 3),
      pointer: isInt(raw.pointer, 0, dbSize - 1) ? raw.pointer : fx.fix(at + '.pointer', Math.min(1500, dbSize - 1)),
      upStreak: isInt(raw.upStreak, 0, 1000) ? raw.upStreak : fx.fix(at + '.upStreak', 0),
      words: {}, history: {}, streak: null, today: null,
      points: isInt(raw.points, 0, 1e9) ? raw.points : fx.fix(at + '.points', 0),
      daysPlayed: isInt(raw.daysPlayed, 0, DAY_MAX) ? raw.daysPlayed : fx.fix(at + '.daysPlayed', 0),
      missions: {},
      hardMode: typeof raw.hardMode === 'boolean' ? raw.hardMode : fx.fix(at + '.hardMode', false)
    };
    if (has(raw, 'gender')) {
      if (validGender(raw.gender)) p.gender = raw.gender;
      else fx.fix(at + '.gender');
    }
    if (isObj(raw.words)) {
      Object.keys(raw.words).forEach(function (k) {
        if (!numKey(k, dbSize - 1)) { fx.fix(at + '.words.key'); return; }
        var w = cleanWord(raw.words[k], at + '.words.' + k, fx);
        if (w) p.words[k] = w;
      });
    } else fx.fix(at + '.words');
    if (isObj(raw.history)) {
      Object.keys(raw.history).forEach(function (k) {
        var h = raw.history[k];
        if (numKey(k, DAY_MAX) && Array.isArray(h) && h.length === 2 && isInt(h[1], 0, 1e6) && isInt(h[0], 0, h[1])) p.history[k] = [h[0], h[1]];
        else fx.fix(at + '.history');
      });
    } else fx.fix(at + '.history');
    var st = raw.streak;
    if (isObj(st)) {
      fx.extra(st, ['count', 'lastDay', 'freezes', 'best'], at + '.streak');
      p.streak = {
        count: isInt(st.count, 0, DAY_MAX) ? st.count : fx.fix(at + '.streak.count', 0),
        lastDay: (st.lastDay === null || isDay(st.lastDay)) ? st.lastDay : fx.fix(at + '.streak.lastDay', null),
        freezes: isInt(st.freezes, 0, 10) ? st.freezes : fx.fix(at + '.streak.freezes', 0)
      };
      if (has(st, 'best')) p.streak.best = isInt(st.best, 0, DAY_MAX) ? st.best : fx.fix(at + '.streak.best', p.streak.count);
    } else p.streak = fx.fix(at + '.streak', { count: 0, lastDay: null, freezes: 0, best: 0 });
    if (isObj(raw.missions)) {
      Object.keys(raw.missions).forEach(function (k) {
        if (!numKey(k, DAY_MAX)) { fx.fix(at + '.missions.key'); return; }
        var m = raw.missions[k];
        // a broken mission is closed, never reopened, so its points can't be claimed twice
        if (!isObj(m) || !isInt(m.id, 0, dbSize - 1)) { p.missions[k] = fx.fix(at + '.missions', { id: 0, status: 'skipped' }); return; }
        fx.extra(m, ['id', 'status'], at + '.missions');
        p.missions[k] = { id: m.id, status: oneOf(m.status, MISSION_STATUS) ? m.status : fx.fix(at + '.missions.status', 'skipped') };
      });
    } else fx.fix(at + '.missions');
    if (has(raw, 'sprintBest')) { if (isInt(raw.sprintBest, 0, 1e6)) p.sprintBest = raw.sprintBest; else fx.fix(at + '.sprintBest'); }
    if (has(raw, 'lastChallenge')) {
      if (typeof raw.lastChallenge === 'string' && /^[0-9A-Z-]{1,40}$/.test(raw.lastChallenge)) p.lastChallenge = raw.lastChallenge;
      else fx.fix(at + '.lastChallenge');
    }
    if (has(raw, 'countedReplies')) {
      if (Array.isArray(raw.countedReplies)) {
        p.countedReplies = raw.countedReplies.filter(function (r) { return typeof r === 'string' && /^[0-9A-Z]{1,12}$/.test(r); }).slice(-50);
        if (p.countedReplies.length !== raw.countedReplies.length) fx.fix(at + '.countedReplies');
      } else fx.fix(at + '.countedReplies');
    }
    p.today = cleanSession(raw.today, p.words, dbSize, fx);
    // A word seen in today's lesson waits in box 0 until the session ends. If its session is gone, it comes
    // back as a review instead of being stuck out of rotation.
    var waiting = {};
    if (p.today && !p.today.complete) p.today.newDone.forEach(function (id) { waiting[id] = true; });
    Object.keys(p.words).forEach(function (k) {
      var w = p.words[k];
      if (w.s === 'learning' && w.box === 0 && !waiting[k]) { w.box = 1; w.due = p.today ? p.today.day : 0; fx.fix(at + '.words.' + k + '.waiting'); }
    });
    return p;
  }

  function sanitizeState(raw, dbSize) {
    dbSize = isInt(dbSize, 1, 1e6) ? dbSize : DB_SIZE;
    if (!isObj(raw) || !Array.isArray(raw.profiles)) return null;
    if (isInt(raw.v, STATE_V + 1, 1e9)) return { newer: raw.v };
    var fx = new Fixer();
    if (raw.v !== STATE_V) fx.fix('v');
    fx.extra(raw, APP_FIELDS, 'app');
    var profiles = [];
    raw.profiles.slice(0, 2).forEach(function (rp, i) { var p = cleanProfile(rp, i, dbSize, fx); if (p) profiles.push(p); });
    if (raw.profiles.length > 2) fx.fix('profiles.extra');
    if (raw.profiles.length && !profiles.length) return null;      // nothing usable: leave the save untouched
    if (profiles.length === 2 && profiles[0].id === profiles[1].id) profiles[1].id = fx.fix('profiles.1.id', profiles[1].id + 'b');
    var partner = cleanText(raw.partnerName, 20);
    var state = {
      v: STATE_V, profiles: profiles,
      active: isInt(raw.active, 0, Math.max(0, profiles.length - 1)) ? raw.active : fx.fix('active', 0),
      dayOffset: isInt(raw.dayOffset, -36500, 36500) ? raw.dayOffset : fx.fix('dayOffset', 0),
      voice: typeof raw.voice === 'boolean' ? raw.voice : fx.fix('voice', true),
      couplePoints: isInt(raw.couplePoints, 0, 1e9) ? raw.couplePoints : fx.fix('couplePoints', 0),
      partnerName: partner === raw.partnerName ? partner : fx.fix('partnerName', partner)
    };
    if (has(raw, 'partnerGender')) {
      if (validGender(raw.partnerGender)) state.partnerGender = raw.partnerGender;
      else fx.fix('partnerGender');
    }
    if (has(raw, 'voiceURI')) { if (typeof raw.voiceURI === 'string' && raw.voiceURI.length <= 500) state.voiceURI = raw.voiceURI; else fx.fix('voiceURI'); }
    if (has(raw, 'voiceSlow')) { if (typeof raw.voiceSlow === 'boolean') state.voiceSlow = raw.voiceSlow; else fx.fix('voiceSlow'); }
    if (has(raw, 'savedAt')) { if (isInt(raw.savedAt, 0, 1e14)) state.savedAt = raw.savedAt; else fx.fix('savedAt'); }
    return { state: state, fixes: fx.fixes, notes: fx.notes };
  }

  function tune(o) { for (var k in o) T[k] = o[k]; }
  return {
    STATE_V: STATE_V, sanitizeState: sanitizeState, normalizeCode: normalizeCode,
    F: F, REVIEW_CAP: REVIEW_CAP, SPOT_CAP: SPOT_CAP, tune: tune, SPOT_DAYS: SPOT_DAYS, KEEP_FRESH: KEEP_FRESH,
    rngFrom: rngFrom, hashStr: hashStr, shuffle: shuffle, dayNumber: dayNumber, tierOfIndex: tierOfIndex,
    newProfile: newProfile, royalName: royalName, stats: stats, dueList: dueList, highestTier: highestTier,
    onKnown: onKnown, onUnknown: onUnknown, pickNew: pickNew,
    startSession: startSession, nextCard: nextCard, answerCard: answerCard, finishLesson: finishLesson,
    buildQuiz: buildQuiz, answerQuiz: answerQuiz, finishSession: finishSession,
    definitionChoices: definitionChoices, synonymChoices: synonymChoices, needsHint: needsHint,
    learnedIds: learnedIds, secretWord: secretWord,
    sprintPoints: sprintPoints, sprintPool: sprintPool, storyWords: storyWords,
    encodeChallenge: encodeChallenge, decodeChallenge: decodeChallenge, encodeReply: encodeReply, decodeReply: decodeReply,
    normalizeCode: normalizeCode
  };
});
