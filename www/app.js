const root = document.getElementById('app');
/* The Last Word prototype UI. Everything runs on the device: no accounts, no servers, no tracking. */
{
'use strict';
const E = window.CoupletsEngine, F = E.F;
const KEY = 'The Last Word-prototype-v1';
const POS = { n: 'noun', v: 'verb', a: 'adjective', r: 'adverb' };
let DB = [];
let app = null;
let ui = { view: 'loading' };
const rng = Math.random;
let timer = null, autoT = null;

const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const reEsc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// The test-day offset counts only while the test tools are on, so a phone build ignores it, even in a restored backup.
const today = () => E.dayNumber(new Date()) + (TEST_TOOLS ? (app.dayOffset || 0) : 0);
// Prototype only: the test-day bar on home and the jump buttons in Settings move the calendar ahead
// so reviews (1, 3, 7 and 30 days) can be tried without waiting. Set to false before release.
const TEST_TOOLS = false;
const APP_VERSION = '0.9.0 beta 1';
const JUMPS = [1, 3, 7, 30];
const testDate = () => new Date(today() * 864e5).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
const P = () => app.profiles[app.active];
const partnerOf = p => app.profiles.find(x => x !== p) || null;
const missionLabel = s => s === 'sneaked' ? 'slipped in unnoticed' : s === 'caught' ? 'caught' : s === 'skipped' ? 'skipped' : 'open';
const profileName = p => E.royalName(p.name, p.gender);
const partnerName = p => {
  const q = partnerOf(p);
  return q ? profileName(q) : (E.royalName(app.partnerName, app.partnerGender) || 'your partner');
};
// Phone apps (Capacitor): Android's app view has no speech voice, so there the words are read by the
// @capacitor-community/text-to-speech plugin, which uses the phone's own voices (see the kit README).
function nativeTTS() {
  const C = window.Capacitor;
  if (!C || typeof C.isNativePlatform !== 'function' || !C.isNativePlatform()) return null;
  if (C.Plugins && C.Plugins.TextToSpeech) return C.Plugins.TextToSpeech;
  return typeof C.registerPlugin === 'function' ? C.registerPlugin('TextToSpeech') : null;
}
const canSpeak = typeof window.speechSynthesis !== 'undefined' || !!nativeTTS();
const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
const fmt = n => n.toLocaleString('en-US');
const nWords = n => fmt(n) + (n === 1 ? ' word' : ' words');
const cleanName = s => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 20);
// Both names are required and must differ, so turns, scores and challenges are always clear
function nameProblem(mine, theirs) {
  if (!mine) return ['mine', 'Please enter your first name.'];
  if (!theirs) return ['theirs', "Please enter your partner's first name."];
  if (mine.toLowerCase() === theirs.toLowerCase()) return ['theirs', 'Use two different names so turns are clear, for example add an initial.'];
  return null;
}
function formError(boxId, msg, fieldId) {
  const box = document.getElementById(boxId); if (box) { box.textContent = msg; box.hidden = false; }
  document.querySelectorAll('[aria-invalid]').forEach(x => x.removeAttribute('aria-invalid'));
  const f = document.getElementById(fieldId); if (f) { f.setAttribute('aria-invalid', 'true'); f.focus(); }
}
// a definition shown as an answer option never gives away its own word
const optDef = id => DB[id][F.def].replace(new RegExp('\\b' + reEsc(DB[id][F.word]) + '\\b', 'gi'), '___');

// ---------------------------------------------------------------- storage (this device only)
// Progress is saved only on this device. Whatever is read back, a save or a restored backup, goes through
// E.sanitizeState first, and nothing is thrown away: a save that can't be used is kept exactly as it is,
// saving pauses, and the player decides. In the phone apps every save is also mirrored to the app's native
// storage (Capacitor Preferences), which the system doesn't clear to free up space the way it may clear a
// web view's storage; on start the newer of the two copies is used.
const KEPT = KEY + ':kept:';             // + a slot name: one copy per slot, so kept copies can't pile up
const KEPT_SLOTS = ['restore', 'repaired', 'unreadable'];
let storageHold = null;                  // {kind: 'newer' | 'unreadable', text} while saving is paused
let saveT = 0, mirrorT = 0, mirrorText = null, saveFailed = false, prefsPlugin;
function nativePrefs() {
  if (prefsPlugin !== undefined) return prefsPlugin;
  const C = window.Capacitor;
  prefsPlugin = null;
  if (C && typeof C.isNativePlatform === 'function' && C.isNativePlatform()) {
    prefsPlugin = (C.Plugins && C.Plugins.Preferences) || (typeof C.registerPlugin === 'function' ? C.registerPlugin('Preferences') : null);
  }
  return prefsPlugin;
}
function readState(text) {               // -> {state, fixes} or {problem: 'newer' | 'unreadable'}
  let raw;
  try { raw = JSON.parse(text); } catch (e) { return { problem: 'unreadable' }; }
  const r = E.sanitizeState(raw, DB.length);
  return !r ? { problem: 'unreadable' } : r.newer ? { problem: 'newer' } : r;
}
async function loadSaved() {
  let local = null, mirror = null;
  try { local = localStorage.getItem(KEY); } catch (e) { local = null; }
  const prefs = nativePrefs();
  if (prefs) try { const r = await prefs.get({ key: KEY }); if (r && typeof r.value === 'string') mirror = r.value; } catch (e) { mirror = null; }
  const copies = [local, mirror !== local ? mirror : null].filter(t => t != null).map(text => Object.assign(readState(text), { text }));
  const newer = copies.find(c => c.problem === 'newer');
  if (newer) return { hold: { kind: 'newer', text: newer.text } };      // never write over progress from a newer app
  const good = copies.filter(c => c.state).sort((a, b) => (b.state.savedAt || 0) - (a.state.savedAt || 0));
  if (!good.length) return copies.length ? { hold: { kind: 'unreadable', text: copies[0].text } } : { state: null };
  copies.forEach(c => { if (c.problem === 'unreadable') keepCopy('unreadable', c.text); });
  if (good[0].fixes) keepCopy('repaired', good[0].text, true);
  return { state: good[0].state, repaired: good[0].fixes > 0 };
}
function keepCopy(slot, text, onlyIfEmpty) {
  try {
    if (onlyIfEmpty && localStorage.getItem(KEPT + slot) !== null) return true;
    localStorage.setItem(KEPT + slot, text);
    localStorage.setItem(KEPT + slot + ':at', String(Date.now()));
    return true;
  } catch (e) { return false; }
}
function keptCopy(slot) {
  try {
    const text = localStorage.getItem(KEPT + slot);
    return text == null ? null : { slot, text, at: Number(localStorage.getItem(KEPT + slot + ':at')) || 0 };
  } catch (e) { return null; }
}
function dropKept(slot) { try { localStorage.removeItem(KEPT + slot); localStorage.removeItem(KEPT + slot + ':at'); } catch (e) { /* nothing kept */ } }
function save() {
  if (storageHold) return;               // never write over a save the player hasn't decided about
  clearTimeout(saveT);
  saveT = setTimeout(writeNow, 120);
}
function writeNow() {
  clearTimeout(saveT); saveT = 0;
  if (storageHold || !app) return;
  app.savedAt = Date.now();
  const text = JSON.stringify(app);
  try { localStorage.setItem(KEY, text); saveFailed = false; }
  catch (e) { if (!saveFailed && !nativePrefs()) { saveFailed = true; toast("Progress couldn't be saved: this device's storage is full."); } }
  if (nativePrefs()) { mirrorText = text; clearTimeout(mirrorT); mirrorT = setTimeout(writeMirror, 1000); }
}
function writeMirror() {
  clearTimeout(mirrorT); mirrorT = 0;
  const prefs = nativePrefs(), text = mirrorText;
  mirrorText = null;
  if (prefs && text != null) prefs.set({ key: KEY, value: text }).catch(() => { if (!saveFailed) { saveFailed = true; toast("Progress couldn't be saved on this phone."); } });
}
function flushSave() { if (saveT) writeNow(); if (mirrorT) writeMirror(); }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushSave(); });
window.addEventListener('pagehide', flushSave);

// ---------------------------------------------------------------- backup codes
// A backup code is the whole save as text, compressed when the device can, to paste into a note or a message
// and restore on another phone. With a passphrase (12+ characters) the code is locked: PBKDF2-SHA-256 with
// 600,000 rounds turns the passphrase into an AES-256-GCM key, and the round count travels in the code so
// older codes keep opening if it changes. A device that can't encrypt makes no code at all rather than an
// unlocked one. Older codes (The Last Word-BACKUP: and the reviewed kit's The Last Word-ENC1:) still restore.
const CODE_PLAIN = 'The Last Word-BACKUP2:', CODE_LOCKED = 'The Last Word-LOCKED2:', CODE_V1 = 'The Last Word-BACKUP:', CODE_ENC1 = 'The Last Word-ENC1:';
const ROUNDS = 600000, MIN_PASS = 12, MAX_CODE = 16000000, MAX_SAVE_BYTES = 32000000;
const canLock = () => !!(window.crypto && window.crypto.subtle && window.crypto.getRandomValues);
const canZip = () => typeof CompressionStream === 'function' && typeof DecompressionStream === 'function';
const cleanPass = s => String(s || '').normalize('NFC').trim();
function toB64(bytes) { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s); }
function fromB64(text) { const bin = atob(text.replace(/\s+/g, '')), out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; }
async function pipe(bytes, stream, limit) {
  const reader = new Blob([bytes]).stream().pipeThrough(stream).getReader(), parts = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    if (limit && n > limit) { reader.cancel().catch(() => {}); throw new Error('bad'); }   // a small code that unpacks into gigabytes
    parts.push(value);
  }
  const out = new Uint8Array(n);
  let o = 0;
  for (const part of parts) { out.set(part, o); o += part.length; }
  return out;
}
async function passKey(pass, salt, rounds, use) {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: rounds, hash: 'SHA-256' }, material, { name: 'AES-GCM', length: 256 }, false, [use]);
}
// After the label, base64 of: [2][flags: 1 compressed, 2 locked] then the save; when locked, [rounds: 4 bytes]
// [salt: 16][iv: 12] and the AES-GCM ciphertext with its tag, the first 22 bytes authenticated as well.
async function makeBackupCode(state, pass) {
  const json = new TextEncoder().encode(JSON.stringify(state));
  let body = json, flags = 0;
  if (canZip()) { const z = await pipe(json, new CompressionStream('deflate')); if (z.length < json.length) { body = z; flags = 1; } }
  if (!pass) { const out = new Uint8Array(2 + body.length); out[0] = 2; out[1] = flags; out.set(body, 2); return CODE_PLAIN + toB64(out); }
  const head = new Uint8Array(34);
  head[0] = 2; head[1] = flags | 2;
  new DataView(head.buffer).setUint32(2, ROUNDS);
  head.set(crypto.getRandomValues(new Uint8Array(16)), 6);
  head.set(crypto.getRandomValues(new Uint8Array(12)), 22);
  const key = await passKey(pass, head.slice(6, 22), ROUNDS, 'encrypt');
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: head.slice(22, 34), additionalData: head.slice(0, 22) }, key, body));
  const out = new Uint8Array(34 + ct.length);
  out.set(head); out.set(ct, 34);
  return CODE_LOCKED + toB64(out);
}
// Returns the save as JSON text, or throws Error('needpass' | 'wrongpass' | 'nocrypto' | 'nozip' | 'bad').
async function readBackupCode(code, pass) {
  const t = code.trim();
  if (t.startsWith(CODE_PLAIN) || t.startsWith(CODE_LOCKED)) {
    const b = fromB64(t.slice(t.indexOf(':') + 1)), locked = t.startsWith(CODE_LOCKED);
    if (b.length < 2 || b[0] !== 2 || (b[1] & ~3) || !!(b[1] & 2) !== locked) throw new Error('bad');
    let body = b.subarray(2);
    if (locked) {
      if (!pass) throw new Error('needpass');
      if (!canLock()) throw new Error('nocrypto');
      if (b.length < 34 + 16) throw new Error('bad');
      const rounds = new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(2);
      if (rounds < 100000 || rounds > 5000000) throw new Error('bad');
      const key = await passKey(pass, b.slice(6, 22), rounds, 'decrypt');
      try { body = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.slice(22, 34), additionalData: b.slice(0, 22) }, key, b.slice(34))); }
      catch (e) { throw new Error('wrongpass'); }
    }
    if (b[1] & 1) { if (!canZip()) throw new Error('nozip'); body = await pipe(body, new DecompressionStream('deflate'), MAX_SAVE_BYTES); }
    return new TextDecoder('utf-8', { fatal: true }).decode(body);
  }
  if (t.startsWith(CODE_ENC1)) {          // made by the reviewed kit: 120,000 rounds, then salt | iv | ciphertext
    if (!pass) throw new Error('needpass');
    if (!canLock()) throw new Error('nocrypto');
    const b = fromB64(t.slice(CODE_ENC1.length));
    if (b.length < 29) throw new Error('bad');
    const key = await passKey(pass, b.slice(0, 16), 120000, 'decrypt');
    try { return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.slice(16, 28) }, key, b.slice(28))); }
    catch (e) { throw new Error('wrongpass'); }
  }
  return decodeURIComponent(escape(atob((t.startsWith(CODE_V1) ? t.slice(CODE_V1.length) : t).replace(/\s+/g, ''))));
}
function restoreError(kind) {
  if (kind === 'needpass') return 'This code is locked. Type its passphrase above, then tap Restore.';
  if (kind === 'wrongpass') return "That passphrase doesn't open this code. Check it and try again.";
  if (kind === 'nocrypto') return 'Locked codes open only in the phone app or on a secure (https) page.';
  if (kind === 'nozip') return 'This code needs a newer browser or phone to open.';
  return "That backup code didn't work. Check that all of it was copied.";
}
function testBar() {
  if (!TEST_TOOLS) return '';
  const off = app.dayOffset || 0;
  return `<div class="testbar" role="group" aria-label="Test days, prototype only">
    <div class="tb-head"><span><b>Test day:</b> ${esc(testDate())} · ${off ? `${plural(off, 'day')} ahead` : 'today'}</span>${off ? '<button class="link" data-a="jump" data-d="0">Back to today</button>' : ''}</div>
    <div class="tb-row">${JUMPS.map(n => `<button class="tbchip" data-a="jump" data-d="${n}" aria-label="Jump ahead ${plural(n, 'day')}">+${plural(n, 'day')}</button>`).join('')}</div></div>`;
}
function fresh() { return { v: 1, profiles: [], active: 0, dayOffset: 0, voice: true, couplePoints: 0, partnerName: '' }; }

// ---------------------------------------------------------------- small helpers
function toast(msg) {
  const t = document.createElement('div');
  t.className = 'toast'; t.textContent = msg; document.body.appendChild(t);
  setTimeout(() => t.remove(), 1800);
}
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); toast('Copied. Paste it into a message.'); }
  catch (e) { ui.copyFallback = text; render(); }
}
// ---------------------------------------------------------------- voice
// Words are read by the clearest English voice on the device: Apple's Premium and Enhanced voices,
// Microsoft's Natural voices and Google's voices first; robotic "compact" and novelty voices never.
// Players can pick another voice and a slower speed in Settings; the choice is remembered.
const NOVELTY_VOICE = /\b(Albert|Bad News|Bahh|Bells|Boing|Bubbles|Cellos|Deranged|Good News|Hysterical|Jester|Junior|Organ|Superstar|Trinoids|Whisper|Wobble|Zarvox|Fred|Ralph|Kathy|Princess|Grandma|Grandpa|Eddy|Flo|Reed|Rocko|Sandy|Shelley)\b/i;
function voiceRank(v) {
  const n = v.name || '', lang = v.lang || '';
  if (!/^en([-_]|$)/i.test(lang)) return -1;
  if (NOVELTY_VOICE.test(n)) return 0;
  let s = 10;
  if (/premium/i.test(n)) s += 60; else if (/enhanced/i.test(n)) s += 50;
  if (/natural|neural/i.test(n)) s += 45;
  if (/^google/i.test(n)) s += 30;
  if (/\b(Samantha|Ava|Allison|Susan|Zoe|Evan|Nathan|Tom|Joelle|Noelle|Karen|Daniel|Serena|Moira|Tessa|Matilda|Lee|Aria|Jenny|Guy|Libby|Sonia|Ryan|Natasha|William)\b/i.test(n)) s += 15;
  if (/compact/i.test(n)) s -= 20;
  if (/^en[-_]US/i.test(lang)) s += 6; else if (/^en[-_](GB|AU|CA|IE|NZ)/i.test(lang)) s += 4;
  return s;
}
let voices = [];
// Only voices stored on the device: an online voice would send each word to a speech server.
const rankVoices = list => list.filter(v => v && v.localService !== false && voiceRank(v) > 0).sort((x, y) => voiceRank(y) - voiceRank(x));
function loadVoices() {
  try { if (typeof window.speechSynthesis !== 'undefined') voices = rankVoices(speechSynthesis.getVoices()); } catch (e) { voices = []; }
}
async function loadNativeVoices() {
  const tts = nativeTTS(); if (!tts) return;
  try { const r = await tts.getSupportedVoices(); voices = rankVoices((r.voices || []).map((v, i) => Object.assign({}, v, { index: i }))); } catch (e) { /* keep the web voices */ }
}
if (typeof window.speechSynthesis !== 'undefined') {
  loadVoices();
  try { speechSynthesis.addEventListener('voiceschanged', () => { loadVoices(); if (ui.view === 'settings') render(); }); } catch (e) { /* older browsers */ }
}
loadNativeVoices();
const chosenVoice = () => voices.find(v => v.voiceURI === app.voiceURI) || voices[0] || null;
const ACCENT = { US: 'US', GB: 'UK', AU: 'Australia', CA: 'Canada', IE: 'Ireland', IN: 'India', NZ: 'New Zealand', ZA: 'South Africa', SG: 'Singapore' };
function voiceLabel(v) {
  const region = ((v.lang || '').split(/[-_]/)[1] || '').toUpperCase();
  return v.name.replace(/^Microsoft /, '').replace(/ - English \(.*\)$/, '') + ' · ' + (ACCENT[region] || v.lang);
}
function speakWeb(text, v, rate) { if (typeof window.speechSynthesis === 'undefined') return; try { if (speechSynthesis.speaking || speechSynthesis.pending) speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text); u.lang = v ? v.lang : 'en-US'; if (v && v.index == null) u.voice = v; u.rate = rate; speechSynthesis.speak(u); } catch (e) {} }
function speak(text) { if (!canSpeak || !app.voice) return; if (!voices.length) loadVoices(); const v = chosenVoice(); const rate = app.voiceSlow ? 0.7 : 0.92, tts = nativeTTS(); if (tts) { const opts = { text, lang: v ? v.lang : 'en-US', rate }; if (v && v.index != null) opts.voice = v.index; tts.speak(opts).catch(() => speakWeb(text, v, rate)); return; } speakWeb(text, v, rate); }
function voiceSettings() {
  const cur = chosenVoice(), natural = voices.some(v => /premium|enhanced|natural|neural/i.test(v.name));
  const apple = /iPhone|iPad|Macintosh/.test(navigator.userAgent);
  return `${voices.length > 1 ? `<label for="s-voice">Voice</label><select id="s-voice">${voices.map(v => `<option value="${esc(v.voiceURI)}" ${v === cur ? 'selected' : ''}>${esc(voiceLabel(v))}</option>`).join('')}</select>` : ''}
    <div class="row" style="margin-top:10px"><button class="chip ${!app.voiceSlow ? 'right' : ''}" data-a="vslow" data-v="0">Normal speed</button><button class="chip ${app.voiceSlow ? 'right' : ''}" data-a="vslow" data-v="1">Slower</button></div>
    <button class="btn ghost sm" style="margin-top:10px" data-a="vtest">${I.speaker} Hear a sample</button>
    ${natural ? '' : `<p class="small muted">For a more natural voice, ${apple ? 'download a free Enhanced or Premium English voice in Settings: Accessibility, Read &amp; Speak (called Spoken Content before iOS 26), Voices, English. They can be 100 MB or more, so use Wi-Fi. Then come back here and pick it' : "add a higher-quality English voice in your device's text-to-speech settings, then come back here and pick it"}.</p>`}`;
}
function highlight(sentence, word) {
  const stem = word.slice(0, Math.max(4, word.length - 2));
  const re = new RegExp('\\b(' + reEsc(stem) + "[a-z]*)", 'i');
  return esc(sentence).replace(re, '<mark>$1</mark>');
}
function stopTimers() { clearInterval(timer); clearTimeout(autoT); timer = null; autoT = null; }
function go(view, extra) { if (ui.view === 'sprint' && ui.g && ui.g.running) finishSprint('left'); stopTimers(); ui = Object.assign({ view }, extra || {}); render(); window.scrollTo(0, 0); }

const svg = (d, extra) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${extra || ''}>${d}</svg>`;
const I = {
  crown: svg('<path d="m3 6 5 4 4-6 4 6 5-4-2 12H5L3 6Zm2 15h14"/>'),
  book: svg('<path d="M12 6C9 4 6 4 3 5v14c3-1 6-1 9 1 3-2 6-2 9-1V5c-3-1-6-1-9 1v14"/>'),
  gear: svg('<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>'),
  close: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
  back: svg('<path d="M15 5l-7 7 7 7"/>'),
  speaker: svg('<path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/>'),
  check: svg('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
  x: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
  flame: svg('<path d="M12 22c4 0 7-2.7 7-6.8 0-3.6-2.6-5.9-4.4-8.6-.6 2-1.6 3.2-3 3.7C12 7 10.8 4.2 8.6 2 8.4 6 5 8.6 5 13.6 5 18.6 8 22 12 22z"/>', 'style="color:#ff7a1a"'),
  secret: svg('<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3 8l9 6 9-6"/>'),
  code: svg('<path d="M8 8l-4 4 4 4M16 8l4 4-4 4M14 5l-4 14"/>'),
  enter: svg('<path d="M10 17l5-5-5-5M15 12H3M21 3v18"/>'),
  duel: svg('<path d="M4 20l7-7M20 20l-7-7M5 4l5 5-2 2-5-5zM19 4l-5 5 2 2 5-5z"/>'),
  match: svg('<rect x="3" y="4" width="7" height="6" rx="1.5"/><rect x="14" y="14" width="7" height="6" rx="1.5"/><path d="M10 7h4v10"/>'),
  scramble: svg('<rect x="3" y="3" width="8" height="8" rx="2"/><rect x="13" y="13" width="8" height="8" rx="2"/><path d="M13 7h5v3M11 17H6v-3"/>'),
  sprint: svg('<circle cx=\"12\" cy=\"13.5\" r=\"7.5\"/><path d=\"M12 9.5v4l2.5 1.6M9.5 2.5h5M12 2.5V6\"/>'),
  story: svg('<path d=\"M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8a2.5 2.5 0 0 1-2.5 2.5H10l-5 4v-4.2A2.5 2.5 0 0 1 4 13.5z\"/><path d=\"M8.5 8h7M8.5 11.5h4.5\"/>')
};

// ---------------------------------------------------------------- word pools for games
function myPool(p, min) {
  const t = today();
  let ids = E.learnedIds(p);
  const q = partnerOf(p);
  if (q) ids = ids.concat(E.learnedIds(q));
  if (ids.length < (min || 8)) for (const k in p.words) if (p.words[k].s === 'known') ids.push(Number(k));
  ids = Array.from(new Set(ids));
  if (ids.length < (min || 8)) {
    const lo = Math.max(0, p.pointer - 800), hi = Math.min(DB.length - 1, p.pointer + 800);
    while (ids.length < (min || 8)) ids.push(lo + Math.floor(rng() * (hi - lo)));
  }
  void t;
  return E.shuffle(Array.from(new Set(ids)), rng);
}

// ---------------------------------------------------------------- views
const V = {};

function wordmark() {
  return `<div class="brand" role="img" aria-label="The Last Word">
    <span aria-hidden="true">${I.crown} The Last</span><b aria-hidden="true">Word</b>
  </div>`;
}

function genderField(id, label, value = '') {
  const options = [['', 'No title'], ['male', 'Male (Prince)'], ['female', 'Female (Princess)']];
  return `<label for="${id}">${label} <span class="small muted">(optional)</span></label>
    <select id="${id}">${options.map(([key, text]) =>
      `<option value="${key}"${key === value ? ' selected' : ''}>${text}</option>`).join('')}</select>`;
}

V.loading = () => `<div class="loading-screen">${wordmark()}
  <p class="muted">${esc(ui.msg || 'Unpacking 10,000 words…')}</p></div>`;

V.error = () => `<div style="padding:40px 8px"><h2>The Last Word could not load its word list</h2><p class="muted">${esc(ui.msg)}</p>
  <button class="btn" data-a="reload">Try again</button></div>`;

V.welcome = () => `
  <div class="top brand-top">${wordmark()}</div>
  <div class="deck" aria-hidden="true"><div class="card b1"></div><div class="card b2"></div>
    <div class="card front ruled"><h3>Three new words a day, together</h3>
      <div class="slots"><div class="slot done w">candid</div><div class="slot done w">tenacity</div><div class="slot w">?</div></div>
      <div class="meta"><span>Flash cards first. Miss one and it becomes a lesson.</span></div></div></div>
  <form id="welcome" class="sec" autocomplete="off" novalidate>
    <label for="w-name">Your first name</label><input id="w-name" type="text" maxlength="20" autocomplete="off" autocapitalize="words" aria-describedby="w-err">
    ${genderField('w-gender', 'Your gender')}
    <label for="w-partner">Your partner's first name</label><input id="w-partner" type="text" maxlength="20" autocomplete="off" autocapitalize="words" aria-describedby="w-err">
    ${genderField('w-partner-gender', "Your partner's gender")}
    <p class="small muted" style="margin:6px 0 0">You can change names and titles in Settings.</p>
    <div class="note" style="margin-top:8px">Playing on one phone together? Tick the box and you each get your own progress here.</div>
    <label style="display:flex;gap:10px;align-items:center;font-weight:500"><input id="w-same" type="checkbox" style="width:22px;height:22px"> We'll share this phone</label>
    <label>New words a day</label>
    <div class="wrap" role="radiogroup">${[1, 2, 3, 4, 5].map(n => `<button type="button" class="chip ${n === (ui.goal || 3) ? 'right' : ''}" data-a="wgoal" data-n="${n}" aria-pressed="${n === (ui.goal || 3)}">${n}</button>`).join('')}</div>
    <p class="small muted">3 is the sweet spot for remembering words long-term.</p>
    <p class="fb bad" id="w-err" role="alert" hidden></p>
    <button class="btn coral" type="submit" style="margin-top:12px">Start playing</button>
    <button class="link" type="button" data-a="welcomerestore" style="margin-top:14px">Moving from another phone? Restore a backup code</button>
  </form>
  <p class="small muted" style="margin-top:18px">Prototype: your progress stays in this browser only. Nothing is sent anywhere.</p>`;

function topBar(title) {
  return `<div class="top"><button class="iconbtn" data-a="home" aria-label="Back">${I.back}</button><h2 style="margin-right:auto">${esc(title)}</h2>${whoChips()}</div>`;
}
function whoChips() {
  return app.profiles.map((p, i) => `<button class="who c-${esc(p.color)} ${i === app.active ? 'on' : ''}" data-a="who" data-i="${i}" aria-label="Play as ${esc(profileName(p))}">${esc(p.name.slice(0, 1).toUpperCase())}</button>`).join('');
}

const royalIcons = {
  secret: `
    <path fill="#f8dd9c" d="M4 7h24v17a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z"/>
    <path fill="#fff0bc" d="m4 7 11 10a2 2 0 0 0 2 0L28 7Z"/>
    <circle fill="#c6475c" cx="17" cy="19" r="5"/>
    <path stroke="#ffd6ad" d="M17 16.5v5m-2.5-2.5h5"/>`,
  challenge: `
    <path fill="#efac40" d="m4 9 7 5 5-9 5 9 7-5-3 16H7Z"/>
    <path fill="#ffe077" d="M7 22h18v4H7Z"/>
    <path fill="#bd4670" d="m16 14 3 3-3 3-3-3Z"/>
    <circle fill="#ffe890" cx="4" cy="9" r="2"/>
    <circle fill="#ffe890" cx="16" cy="5" r="2"/>
    <circle fill="#ffe890" cx="28" cy="9" r="2"/>`,
  duel: `
    <path fill="#e0edf6" d="M25 4h4v5L14 24l-4-4Z"/>
    <path fill="#dd9c44" d="m8 18 7 7-2 2-7-7Zm2 6-5 5-2-2 5-5Z"/>
    <path fill="#b6c4df" d="M3 4h5l15 16-4 4L3 9Z"/>
    <path fill="#efb756" d="m24 18 2 2-7 7-2-2Zm-2 6 2-2 5 5-2 2Z"/>`,
  sprint: `
    <path fill="#b9dfe0" d="M8 5h16v5c0 3-5 5-7 6 2 1 7 3 7 6v5H8v-5c0-3 5-5 7-6-2-1-7-3-7-6Z"/>
    <path fill="#f4bc52" stroke="none" d="M10 11h12l-6 4Zm0 13 6-5 6 5Z"/>
    <rect fill="#d58d42" x="6" y="3" width="20" height="4" rx="1"/>
    <rect fill="#d58d42" x="6" y="25" width="20" height="4" rx="1"/>`,
  story: `
    <path fill="#c2a3dd" d="M27 4c-9-2-17 6-17 14l4 3c8-1 15-9 13-17Z"/>
    <path fill="none" d="M7 24 22 9m-7 8h5m-2-3 1-4"/>
    <rect fill="#465685" x="4" y="23" width="13" height="6" rx="2"/>
    <path stroke="#e7b96d" d="M7 25.5h7"/>`,
  match: `
    <path fill="#b65372" d="M4 6l9 2 1 9c-1 5-4 8-8 9-3-4-4-7-3-12Z"/>
    <path fill="#3e8b8a" d="m17 8 10-3 2 10c1 5-1 9-5 12-5-2-7-5-8-10Z"/>
    <path fill="#ffdc82" d="m8 11 3 4-3 3-3-3Zm14 0 4 3-2 4-4-3Z"/>`,
  scramble: `
    <path fill="#f0c678" d="M8 5h15a3 3 0 0 1 0 6h-2v14H8a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3Z"/>
    <path fill="#ffe9b0" d="M9 5h14c-2 0-3 2-3 4v12H8a3 3 0 0 0-3 3V8a3 3 0 0 1 4-3Z"/>
    <path fill="#c89052" d="M5 24a3 3 0 0 1 3-3h17v3a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3Z"/>
    <path fill="none" d="M10 11h7m-7 4h5"/>`,
  reviewwords: `
    <path fill="#534d8b" d="M3 7c6-2 10-1 13 2 3-3 7-4 13-2v17c-6-2-10-1-13 2-3-3-7-4-13-2Z"/>
    <path fill="#fff0bc" d="M6 5c5-1 8 1 10 3 2-2 5-4 10-3v16c-5-1-8 1-10 3-2-2-5-4-10-3Z"/>
    <path fill="none" d="M16 8v16m-7-13 3 1m-3 3 3 1m8-4 3-1m-3 5 3-1"/>
    <path fill="#be5372" d="M20 5h3v7l-1.5-1-1.5 1Z"/>`
};

function gameRow(action, title, detail) {
  return `<button class="game-row" data-a="${action}">
    <span class="game-icon" aria-hidden="true"><svg viewBox="0 0 32 32" stroke="#432946" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${royalIcons[action]}</svg></span>
    <span class="game-copy"><strong>${esc(title)}</strong><small>${esc(detail)}</small></span>
  </button>`;
}

V.home = () => {
  const p = P(), t = today(), st = E.stats(p, t);
  const s = p.today && p.today.day === t ? p.today : null;
  const done = !!(s && s.complete);
  const goal = s ? s.goal : p.goal;
  const reviewsLeft = s ? s.reviews.length : Math.min(st.due, E.REVIEW_CAP + E.SPOT_CAP);
  const slots = Array.from({ length: goal }, (_, i) => s && s.newDone[i] != null
    ? `<button type="button" class="slot done w">${esc(DB[s.newDone[i]][F.word])}</button>` : `<div class="slot w">?</div>`).join('');
  const tier = E.highestTier(p);
  const tierName = ['', 'Solid', 'Strong', 'Advanced', 'Expert', 'Wordsmith'][tier];
  const pct = n => (100 * n / DB.length).toFixed(2) + '%';
  const secret = E.secretWord(p, t); save();
  const day = new Date(t * 864e5).toLocaleDateString(undefined, { weekday: 'long', timeZone: 'UTC' });
  const secretDetail = secret
    ? (secret.status === 'open' ? `Slip it into a text to ${partnerName(p)} before 9 p.m.` : 'Played today: ' + missionLabel(secret.status))
    : 'Unlocks after your first learned word';
  return `
  <div class="top brand-top">${wordmark()}${whoChips()}
    ${app.profiles.length < 2 ? `<button class="who add" data-a="addpartner" aria-label="Add partner on this phone">+</button>` : ''}
    <button class="iconbtn" data-a="settings" aria-label="Settings">${I.gear}</button></div>
  <div class="home-profile"><span>${esc(profileName(p))} · Tier ${tier}: ${tierName}</span><span class="pill">${I.flame.replace('<svg', '<svg width="15" height="15"')} ${plural(p.streak.count, 'day')}</span></div>
  ${testBar()}
  <section class="daily-card" aria-labelledby="daily-title">
    <div class="daily-landscape">
      <p>${done ? 'Complete for today' : esc(day)}</p>
      <h2 id="daily-title">Today at court</h2>
    </div>
    <div class="daily-body">
      <div class="slots">${slots}</div>
      <div class="daily-meta"><span><b>${s ? s.newDone.length : 0}/${goal}</b> new words</span><span><b>${reviewsLeft}</b> ${reviewsLeft === 1 ? 'review' : 'reviews'} due</span></div>
      ${done ? `<p class="small muted" style="text-align:center;margin:6px 0 0">All done for today. New cards tomorrow.</p>`
             : `<button class="btn coral" data-a="start">${s ? 'Continue today’s cards' : 'Begin today’s cards'}</button>`}
    </div>
  </section>

  <div class="sec home-section"><h2>Your word collection</h2>
    <div class="total"><b>${fmt(st.total)}</b><span class="muted">of ${fmt(DB.length)} words</span></div>
    <div class="bar" role="img" aria-label="${st.mastered} mastered, ${st.learning} learning, ${st.known} known"><i style="width:${pct(st.mastered)};background:var(--sun)"></i><i style="width:${pct(st.learning)};background:var(--coral)"></i><i style="width:${pct(st.known)};background:var(--blue)"></i></div>
    <div class="legend"><span><i style="background:var(--sun)"></i>Mastered</span><span><i style="background:var(--coral)"></i>Learning</span><span><i style="background:var(--blue)"></i>Known</span></div>
    <div class="score home-score">
      <div class="stat"><b>${fmt(st.known)}</b><span>Known</span></div>
      <div class="stat"><b>${fmt(st.learned)}</b><span>Learned</span></div>
      <div class="stat"><b>${fmt(st.mastered)}</b><span>Mastered</span></div>
      <div class="stat"><b>${st.retention == null ? '–' : st.retention + '%'}</b><span>Retention</span></div>
    </div>
    <p class="small muted">Total = Known + Learned. Retention is first-try reviews right over the last 30 days.</p>
  </div>

  <div class="sec home-section"><h2>At the royal court</h2>
    <div class="game-list">
      ${gameRow('secret', 'The secret word', secretDetail)}
      ${gameRow('challenge', 'Challenge ' + partnerName(p), 'Send a royal invitation to a 5-word duel')}
      ${gameRow('duel', 'Couch Duel', 'Live 10-round duel')}
      ${gameRow('sprint', 'Synonym Sprint', 'Race the hourglass · 60 seconds solo or live')}
      ${gameRow('story', 'Micro-Story Swap', 'Write a tale together, one sentence at a time')}
    </div>
    <p class="small muted">Couple points: <b>${fmt(app.couplePoints || 0)}</b> · ${esc(app.profiles.map(x => x.name + ' ' + x.points).join(' · '))} · <button class="link" style="padding:0" data-a="names">Change names</button></p>
  </div>

  <div class="sec home-section"><h2>Castle pastimes</h2>
    <div class="game-list">
      ${gameRow('match', 'Word Match', 'Six pairs against the hourglass')}
      ${gameRow('scramble', 'Scramble', 'Reassemble the letters on the scroll')}
      ${gameRow('reviewwords', 'Review Words', 'Revisit learned words in the royal library')}
    </div></div>
  <div class="foot"><button class="link" data-a="settings">Settings</button><button class="link" data-a="about">About and sources</button></div>`;
};

// ---------------------------------------------------------------- daily session
function sessionBar() {
  const s = P().today;
  return `<div class="sbar"><button class="iconbtn" data-a="home" aria-label="Save and leave">${I.close}</button>
    <div class="prog"><span class="dots">${Array.from({ length: s.goal }, (_, i) => `<i class="${i < s.newDone.length ? 'on' : ''}"></i>`).join('')}</span>
    <span>${s.newDone.length}/${s.goal} new · ${plural(s.reviews.length, 'review')} left</span></div></div>`;
}
function tagFor(c, w) {
  if (c.kind === 'new') return '<span class="pill">New card</span>';
  if (c.kind === 'spot') return '<span class="pill">Spot check</span>';
  return `<span class="pill">Review${w && w.s === 'mastered' ? ': keep fresh' : w ? ' · box ' + w.box : ''}</span>`;
}
function sayBtn(word) { return canSpeak && app.voice ? `<button class="iconbtn say" data-a="say" data-w="${esc(word)}" aria-label="Hear it">${I.speaker}</button>` : ''; }

V.card = () => {
  const p = P(), s = p.today, c = ui.card || s.current, r = DB[c.id], w = p.words[c.id];
  let body;
  if (ui.stage === 'front') {
    body = `<div class="row"><button class="btn ghost" data-a="dontknow">I don't know it</button><button class="btn" data-a="know">I know it</button></div>
      <p class="small muted" style="text-align:center;margin-top:12px">Not sure? A quick lesson beats a lucky guess.</p>`;
  } else {
    const ans = ui.stage === 'answered';
    body = `<p class="small muted" style="margin:0 0 8px">Pick the right definition</p><div class="opts">${ui.choices.map((id, i) => {
      let cls = '';
      if (ans && id === c.id) cls = 'right'; else if (ans && i === ui.picked) cls = 'wrong';
      return `<button class="opt ${cls}" data-a="def" data-i="${i}" ${ans ? 'disabled' : ''}><span class="k">${'ABCD'[i]}</span><span>${esc(optDef(id))}</span></button>`;
    }).join('')}</div>`;
    if (ans) body += ui.right
      ? `<div class="fb good">${I.check} ${c.kind === 'new' ? 'Known. On to the next card.' : 'Remembered. It moves up a box.'}</div>`
      : `<div class="fb bad">${I.x} Not quite. Let's learn it properly.</div><button class="btn coral" data-a="tolesson">Learn it</button>`;
  }
  return `${sessionBar()}
    <div class="card flash ruled">${tagFor(c, w).replace('class="pill"', 'class="pill tag"')}${sayBtn(r[F.word])}
      <div class="big w">${esc(r[F.word])}</div><div class="pos">${POS[r[F.pos]]}</div></div>${body}`;
};

function lessonSteps(c, r) {
  const st = c.lesson === 'new' ? ['intro', 'def', 'use'] : ['def', 'use'];
  if (r[F.syn]) st.push('syn');
  if (c.lesson === 'new') st.push('stick');
  return st;
}
V.lesson = () => {
  const p = P(), s = p.today, c = s.current, r = DB[c.id], L = ui.lesson;
  const steps = lessonSteps(c, r), cur = steps[L.step];
  const shown = steps.slice(0, L.step + 1);
  const words = (r[F.sent].match(/[A-Za-z']+/g) || []).length;
  let html = '';
  if (shown.includes('intro') || c.lesson !== 'new') html += r[F.say] ? `<div class="lbl">Say it</div><p>${esc(r[F.say])}</p>` : '';
  if (shown.includes('def')) html += `<div class="lbl">Meaning</div><p>${esc(r[F.def])}</p>`;
  if (shown.includes('use')) html += `<div class="lbl">${words >= 6 ? 'In a sentence' : 'In use'}</div><p>${highlight(r[F.sent], r[F.word])}</p>`;
  if (shown.includes('syn')) {
    const opts = L.synOpts || (L.synOpts = E.synonymChoices(DB, c.id, rng));
    html += `<div class="lbl">Which simple word is closest in meaning?</div><div class="chips">${opts.map((o, i) => {
      let cls = '';
      if (L.synPick != null && o === r[F.syn]) cls = 'right'; else if (L.synPick === i) cls = 'wrong';
      return `<button class="chip ${cls}" data-a="syn" data-i="${i}" ${L.synPick != null ? 'disabled' : ''}>${esc(o)}</button>`;
    }).join('')}</div>`;
    if (L.synPick != null) html += `<div class="fb ${opts[L.synPick] === r[F.syn] ? 'good' : 'bad'}">${opts[L.synPick] === r[F.syn] ? I.check + ' Yes' : I.x + ' Closest is'}: <span class="w">${esc(r[F.word])}</span> ≈ ${esc(r[F.syn])}</div>`;
  }
  if (shown.includes('stick')) {
    const bits = [];
    if (r[F.fam]) bits.push(`<b>Word family:</b> ${esc(r[F.fam].split('|').join(', '))}`);
    if (r[F.ant]) bits.push(`<b>Opposite:</b> ${esc(r[F.ant])}`);
    if (r[F.cn]) bits.push(`<b>Feel:</b> ${r[F.cn] > 0 ? 'a positive word' : 'a negative word'}`);
    html += `<div class="lbl">Make it stick</div>${bits.length ? `<p style="font-size:16px">${bits.join('<br>')}</p>` : ''}
      <div class="note" style="margin-top:10px;color:var(--ink)">Say a sentence about ${esc(partnerName(p))} using <b class="w">${esc(r[F.word])}</b>, out loud. Tonight, explain it to them in your own words.</div>`;
  }
  const needsPick = cur === 'syn' && L.synPick == null;
  const last = L.step >= steps.length - 1;
  return `${sessionBar()}
    <div class="steps">${steps.map((_, i) => `<i class="${i <= L.step ? 'on' : ''}"></i>`).join('')}</div>
    <div class="card lesson lined"><span class="tag stamp ${c.lesson === 'new' ? '' : 'blue'}">${c.lesson === 'new' ? 'NEW WORD' : 'REFRESH'}</span>${sayBtn(r[F.word])}
      <div class="big w">${esc(r[F.word])}</div><div class="pos">${POS[r[F.pos]]}</div>${html}</div>
    ${needsPick ? '' : `<button class="btn ${last ? 'coral' : ''}" data-a="lnext">${last ? 'Got it' : 'Next'}</button>`}`;
};

V.quiz = () => {
  const p = P(), s = p.today;
  const it = ui.qitem || s.quiz[s.quizPos];
  const r = DB[it.id];
  if (!ui.bank) {
    const firsts = s.quiz.filter(q => !q.retry).map(q => DB[q.id][F.ans]);
    ui.bank = E.shuffle(Array.from(new Set(firsts)), rng);
  }
  const res = ui.qres;
  const filled = res ? `<span class="blank" style="color:${res.correct ? 'var(--good)' : 'var(--bad)'}">${esc(res.correct ? res.v : r[F.ans])}</span>` : '<span class="blank">&nbsp;</span>';
  const sentence = esc(r[F.cloze]).replace('_____', filled);
  const showHint = ui.hint || E.needsHint(r[F.cloze]);
  const first = s.quiz.filter(q => !q.retry).length;
  const n = Math.min(s.quizPos + (res ? 0 : 1), first);
  let answer;
  if (p.hardMode) {
    answer = res ? '' : `<form id="qtype" class="row" autocomplete="off"><input id="q-in" type="text" aria-label="Type the missing word" placeholder="Type the word" autocapitalize="off"><button class="btn sm" type="submit">Check</button></form>`;
  } else {
    answer = `<div class="chips">${ui.bank.map(v => {
      let cls = '';
      if (res && v === res.v) cls = res.correct ? 'right' : 'wrong'; else if (res && !res.correct && v === r[F.ans]) cls = 'right';
      return `<button class="chip w" data-a="qpick" data-v="${esc(v)}" ${res ? 'disabled' : ''} style="font-weight:600">${esc(v)}</button>`.replace('class="chip w"', `class="chip w ${cls}"`);
    }).join('')}</div>`;
  }
  const fb = res ? (res.correct ? `<div class="fb good">${I.check} Right.</div>`
    : `<div class="fb bad">${I.x} It was "${esc(r[F.ans])}". This one comes back at the end.</div><button class="btn" data-a="qnext">Next</button>`) : '';
  return `<div class="sbar"><button class="iconbtn" data-a="home" aria-label="Save and leave">${I.close}</button><div class="prog"><span><b>Final round</b> · fill in the blanks · ${it.retry ? 'second try' : n + ' of ' + first}</span></div></div>
    <div class="card cloze">${sentence}
      ${showHint ? `<div class="hint">Hint: ${esc(optDef(it.id))}</div>` : `<button class="link" data-a="qhint">Show a hint</button>`}</div>
    ${answer}${fb}`;
};

V.results = () => {
  const p = P(), s = p.today, st = E.stats(p, today()), R = s.res;
  const colors = ['#ff5a4f', '#3346ff', '#ffbe1a', '#0f9d58'];
  const conf = Array.from({ length: 26 }, (_, i) => `<i style="left:${(i * 37) % 100}%;background:${colors[i % 4]};animation-delay:${(i % 7) * 0.08}s"></i>`).join('');
  return `<div class="sbar"><button class="iconbtn" data-a="home" aria-label="Home">${I.close}</button><div class="prog"><span>Session complete</span></div></div>
    <div class="card party"><div class="confetti" aria-hidden="true">${conf}</div>
      <div class="muted">Today you learned</div><div class="big w">${plural(s.newDone.length, 'word')}</div>
      <p style="margin:6px 0 0">${s.newDone.map(id => `<span class="w" style="font-size:20px">${esc(DB[id][F.word])}</span>`).join(' · ')}</p></div>
    <div class="score">
      <div class="stat"><b>${R.newKnown}</b><span>Found known</span></div>
      <div class="stat"><b>${R.quizFirst}/${R.quizTotal}</b><span>Quiz first try</span></div>
      <div class="stat"><b>${R.reviewsOk}/${R.reviewsTotal}</b><span>Reviews right</span></div>
      <div class="stat"><b>${p.streak.count}</b><span>Day streak</span></div>
    </div>
    <p class="muted small">Total now <b>${fmt(st.total)}</b> of ${fmt(DB.length)} (${fmt(st.known)} known + ${fmt(st.learned)} learned). Today's words come back tomorrow, then in 3, 7 and 30 days.</p>
    <div class="grid2" style="margin-top:14px"><button class="btn coral" data-a="challenge">Challenge ${esc(partnerName(p))}</button><button class="btn blue" data-a="secret">Secret word</button></div>
    <button class="btn ghost" style="margin-top:10px" data-a="home">Done</button>`;
};

// ---------------------------------------------------------------- couple features
V.secret = () => {
  const p = P(), t = today(), m = E.secretWord(p, t), q = partnerOf(p);
  save();
  if (!m) return topBar('Secret word') + `<p>Your secret word comes from words you've learned. Finish today's cards first and it unlocks.</p><button class="btn coral" data-a="start">Start today's cards</button>`;
  const r = DB[m.id];
  const reveal = `My secret The Last Word word today was "${r[F.word]}" (${r[F.def].replace(/\.$/, '').toLowerCase()}). Did you catch it?`;
  let status = '';
  if (m.status === 'open') status = `<div class="opts">
      <button class="btn coral" data-a="mission" data-s="sneaked">I slipped it in unnoticed (+2 me)</button>
      <button class="btn blue" data-a="mission" data-s="caught">${esc(partnerName(p))} caught it (+2 them)</button>
      <button class="btn ghost" data-a="mission" data-s="skipped">Not today</button></div>`;
  else status = `<div class="note">Today's result: <b>${esc(missionLabel(m.status))}</b>. Each day's word scores once.</div>`;
  let catcher = '';
  if (q) {
    const qm = E.secretWord(q, t);
    if (qm && qm.status === 'open') catcher = `<div class="sec"><h2>Caught ${esc(q.name)}?</h2><form id="catch" class="row" autocomplete="off"><input id="c-guess" type="text" placeholder="Their secret word" aria-label="${esc(q.name)}'s secret word"><button class="btn sm" type="submit">Check</button></form>${ui.catchMsg ? `<p class="fb ${ui.catchOk ? 'good' : 'bad'}">${esc(ui.catchMsg)}</p>` : ''}</div>`;
  }
  return topBar('Secret word') + `
    <p class="muted">Use your word naturally in a text or conversation with ${esc(partnerName(p))} before 9 p.m. If they spot it, they score. If it slips past, you do.</p>
    <div class="card flash ruled" style="min-height:200px">${ui.peek ? `<div class="big w">${esc(r[F.word])}</div><div class="pos">${POS[r[F.pos]]}</div><p class="small" style="margin:12px 0 0">${esc(r[F.def])}</p>`
      : `<button class="btn ghost" data-a="peek" style="width:auto">Tap to see your word</button><p class="small muted">Keep the screen to yourself.</p>`}</div>
    ${status}
    <div class="sec"><h2>Evening reveal</h2><p class="small muted">Send this after 9 p.m. The Last Word never sends anything itself.</p><div class="note" style="color:var(--ink)">${esc(reveal)}</div>
    <button class="btn ghost" style="margin-top:10px" data-a="copy" data-t="${esc(reveal)}">Copy the reveal message</button></div>${catcher}`;
};

V.challenge = () => {
  const p = P();
  let ids = E.learnedIds(p).sort((a, b) => (p.words[b].learnedOn || 0) - (p.words[a].learnedOn || 0) || b - a).slice(0, 5);
  if (ids.length < 5) for (const k in p.words) if (ids.length < 5 && p.words[k].s === 'known' && !ids.includes(Number(k))) ids.push(Number(k));
  if (!ids.length) return topBar('Challenge') + `<p>Play today's cards first. Your challenge is built from the words you learn.</p><button class="btn coral" data-a="start">Start today's cards</button>`;
  const code = E.encodeChallenge(ids);
  p.lastChallenge = code; save();
  const msg = `I've been learning new words on The Last Word. Think you know them? Open The Last Word, tap "Enter a code" and type ${code}`;
  return topBar('Challenge ' + partnerName(p)) + `
    <p class="muted">Your ${plural(ids.length, 'newest word')} turned into a code. It holds only word numbers; ${esc(partnerName(p))}'s phone has the same 10,000 words, so it rebuilds the questions offline.</p>
    <div class="code">${esc(code)}</div>
    <div class="grid2" style="margin-top:10px"><button class="btn coral" data-a="copy" data-t="${esc(msg)}">Copy message</button><button class="btn ghost" data-a="copy" data-t="${esc(code)}">Copy code</button></div>
    <div class="sec"><h2>Got a reply code?</h2><form id="reply" class="row" autocomplete="off"><input id="r-in" type="text" placeholder="RE-XXX-XXX" aria-label="Reply code"><button class="btn sm" type="submit">Check</button></form>
    ${ui.replyMsg ? `<p class="fb ${ui.replyOk ? 'good' : 'bad'}">${esc(ui.replyMsg)}</p>` : ''}</div>
    <p class="small muted">Words in the challenge: ${ids.map(i => `<span class="w">${esc(DB[i][F.word])}</span>`).join(', ')}</p>`;
};

V.enter = () => {
  const g = ui.g;
  if (!g) return topBar('Enter a code') + `<p class="muted">Type the code your partner texted you. Spaces and dashes don't matter.</p>
    <form id="enter" autocomplete="off"><input id="e-in" type="text" placeholder="CPL-XXXXX-XXXX-XXXX-XXXX" aria-label="Challenge code"><button class="btn coral" style="margin-top:10px" type="submit">Play the challenge</button></form>
    ${ui.err ? `<p class="fb bad">${esc(ui.err)}</p>` : ''}`;
  if (g.idx >= g.ids.length) {
    const reply = E.encodeReply(g.code, g.score, g.ids.length);
    const msg = `I got ${g.score}/${g.ids.length} on your The Last Word challenge! Reply code: ${reply}`;
    return topBar('Challenge done') + `<div class="card party"><div class="muted">You scored</div><div class="big w">${g.score} / ${g.ids.length}</div></div>
      <p>Send the reply code back so your partner sees your score.</p><div class="code">${esc(reply)}</div>
      <button class="btn coral" style="margin-top:10px" data-a="copy" data-t="${esc(msg)}">Copy reply message</button>
      <p class="small muted" style="margin-top:12px">The words: ${g.ids.map(i => `<span class="w">${esc(DB[i][F.word])}</span> (${esc(DB[i][F.def].replace(/\.$/, ''))})`).join('; ')}</p>`;
  }
  return topBar(`Challenge · ${g.idx + 1} of ${g.ids.length}`) + mcq(g, 'cq');
};

function mcq(g, action) {
  const id = g.ids[g.idx], r = DB[id];
  if (!g.choices) g.choices = E.definitionChoices(DB, id, rng);
  const ans = g.picked != null;
  return `<div class="card flash ruled" style="min-height:180px"><div class="big w">${esc(r[F.word])}</div><div class="pos">${POS[r[F.pos]]}</div></div>
    <div class="opts">${g.choices.map((cid, i) => {
      let cls = ''; if (ans && cid === id) cls = 'right'; else if (ans && i === g.picked) cls = 'wrong';
      return `<button class="opt ${cls}" data-a="${action}" data-i="${i}" ${ans ? 'disabled' : ''}><span class="k">${'ABCD'[i]}</span><span>${esc(optDef(cid))}</span></button>`;
    }).join('')}</div>${ans ? `<button class="btn" style="margin-top:12px" data-a="${action}next">Next</button>` : ''}`;
}

V.duel = () => {
  const g = ui.g, p = P();
  if (!g) {
    const names = app.profiles.length > 1 ? app.profiles.map(profileName) : [profileName(p), partnerName(p) === 'your partner' ? 'Partner' : partnerName(p)];
    return topBar('Couch Duel') + `<p class="muted">Ten rounds of definitions from both of your word lists. Pass the phone each turn. A question about your partner's word is worth 2 points; a miss can be stolen.</p>
      <div class="vs"><div class="p"><span class="who c-coral">${esc(names[0][0])}</span>${esc(names[0])}</div><div class="muted">vs</div><div class="p">${esc(names[1])}<span class="who c-blue">${esc(names[1][0])}</span></div></div>
      <button class="btn coral" data-a="duelgo" data-n0="${esc(names[0])}" data-n1="${esc(names[1])}">Start the duel</button>`;
  }
  if (g.round >= 10) {
    const w = g.scores[0] === g.scores[1] ? "It's a tie" : (g.scores[0] > g.scores[1] ? g.names[0] : g.names[1]) + ' wins';
    return topBar('Couch Duel') + `<div class="card party"><div class="big w">${esc(w)}</div><p class="muted">${esc(g.names[0])} ${g.scores[0]} · ${esc(g.names[1])} ${g.scores[1]}</p></div>
      <button class="btn coral" data-a="duel">Rematch</button>`;
  }
  const id = g.ids[g.round], r = DB[id];
  if (!g.choices) g.choices = E.definitionChoices(DB, id, rng);
  const who = g.phase === 'steal' ? 1 - g.turn : g.turn;
  const head = `<div class="vs">${[0, 1].map(i => `<div class="p ${i === who && g.phase !== 'reveal' ? 'turn' : ''}"><span class="who c-${i ? 'blue' : 'coral'}">${esc(g.names[i][0])}</span>${esc(g.names[i])} <b>${g.scores[i]}</b></div>`).join('')}</div>`;
  const prompt = g.phase === 'ask' ? `<p><b>${esc(g.names[g.turn])}</b>, round ${g.round + 1} of 10${g.bonus ? ' · worth 2 (your partner\'s word)' : ''}</p><div class="timer"><i id="tbar" style="width:100%"></i></div>`
    : g.phase === 'steal' ? `<p><b>${esc(g.names[1 - g.turn])}</b>, steal it! Pick the right one.</p>` : `<p class="fb ${g.lastOk ? 'good' : 'bad'}">${g.lastOk ? I.check + ' Point scored' : I.x + ' Nobody scored'}</p>`;
  return topBar('Couch Duel') + head + prompt + `<div class="card flash ruled" style="min-height:150px;padding-top:62px"><div class="big w">${esc(r[F.word])}</div></div>
    <div class="opts">${g.choices.map((cid, i) => {
      let cls = '', dis = g.phase === 'reveal' || g.tried.includes(i);
      if (g.phase === 'reveal' && cid === id) cls = 'right'; else if (g.tried.includes(i)) cls = 'wrong';
      return `<button class="opt ${cls}" data-a="duelpick" data-i="${i}" ${dis ? 'disabled' : ''}><span class="k">${'ABCD'[i]}</span><span>${esc(optDef(cid))}</span></button>`;
    }).join('')}</div>${g.phase === 'reveal' ? `<button class="btn" style="margin-top:12px" data-a="duelnext">Pass the phone</button>` : ''}`;
};

V.match = () => {
  const g = ui.g || (ui.g = newMatch());
  if (g.done === g.ids.length) return topBar('Word Match') + `<div class="card party"><div class="muted">All six in</div><div class="big w">${((g.end - g.start) / 1000).toFixed(1)} s</div><p class="muted">${g.misses ? (g.misses === 1 ? '1 miss' : g.misses + ' misses') : 'No misses'}</p></div><button class="btn coral" data-a="match">Play again</button>`;
  return topBar('Word Match') + `<p class="muted small">Tap a word, then its meaning.</p><div class="grid2">
    <div class="matchcol">${g.left.map(id => `<button class="mt w ${g.ok.includes(id) ? 'ok' : ''} ${g.sel === id ? 'sel' : ''}" data-a="mword" data-id="${id}" ${g.ok.includes(id) ? 'disabled' : ''}>${esc(DB[id][F.word])}</button>`).join('')}</div>
    <div class="matchcol">${g.right.map(id => `<button class="mt ${g.ok.includes(id) ? 'ok' : ''} ${g.no === id ? 'no' : ''}" data-a="mdef" data-id="${id}" ${g.ok.includes(id) ? 'disabled' : ''}>${esc(shortDef(optDef(id)))}</button>`).join('')}</div></div>`;
};
const shortDef = d => d.length > 70 ? d.slice(0, 67).replace(/\s+\S*$/, '') + '…' : d;
function newMatch() { const ids = myPool(P(), 6).slice(0, 6); return { ids, left: E.shuffle(ids, rng), right: E.shuffle(ids, rng), ok: [], sel: null, no: null, done: 0, misses: 0, start: Date.now() }; }

V.scramble = () => {
  const g = ui.g || (ui.g = newScramble());
  if (g.round >= g.ids.length) return topBar('Scramble') + `<div class="card party"><div class="muted">Unscrambled</div><div class="big w">${g.score} / ${g.ids.length}</div></div><button class="btn coral" data-a="scramble">Play again</button>`;
  const r = DB[g.ids[g.round]];
  return topBar(`Scramble · ${g.round + 1} of ${g.ids.length}`) + `<p class="muted small">Hint: ${esc(optDef(g.ids[g.round]))}</p>
    <div class="code w" style="font-family:Fraunces,Georgia,serif;letter-spacing:.08em;min-height:62px">${esc(g.built.map(i => g.letters[i]).join('')) || '&nbsp;'}</div>
    <div class="letters">${g.letters.map((l, i) => `<button class="letter" data-a="sletter" data-i="${i}" ${g.built.includes(i) || g.result ? 'disabled' : ''}>${esc(l)}</button>`).join('')}</div>
    ${g.result ? `<p class="fb ${g.result === 'ok' ? 'good' : 'bad'}">${g.result === 'ok' ? I.check + ' Yes!' : I.x + ' It was'} <span class="w">${esc(r[F.word])}</span></p><button class="btn" data-a="snext">Next</button>`
      : `<div class="row"><button class="btn ghost" data-a="sclear">Clear</button><button class="btn ghost" data-a="sgive">Show me</button></div>`}`;
};
function newScramble() {
  const ids = myPool(P(), 12).filter(i => DB[i][F.word].length >= 5 && DB[i][F.word].length <= 10).slice(0, 5);
  const g = { ids, round: 0, score: 0 };
  setScramble(g);
  return g;
}
function setScramble(g) {
  if (g.round >= g.ids.length) return;
  const w = DB[g.ids[g.round]][F.word];
  let letters = w.split('');
  for (let k = 0; k < 6 && letters.join('') === w; k++) letters = E.shuffle(letters, rng);
  g.letters = letters; g.built = []; g.result = null;
}

V.settings = () => {
  const p = P();
  const partner = partnerOf(p);
  const off = app.dayOffset || 0;
  const release = webRelease();
  return topBar('Settings') + `
    <div class="sec" style="margin-top:4px"><h2>App updates</h2>
      ${release ? `<p class="small muted">Web build ${release.slice(0, 7)}</p>` : ''}
      <button class="btn ghost sm" data-a="checkupdate">Check for updates</button>
      <p id="update-status" class="small muted" role="status" hidden></p>
      <button class="btn sm" id="apply-update" data-a="applyupdate" hidden>Open updated app</button>
    </div>
    <form id="names" class="sec" style="margin-top:4px" autocomplete="off" novalidate><h2>Names</h2>
      <label for="s-mine">Your name</label><input id="s-mine" type="text" maxlength="20" autocapitalize="words" value="${esc(p.name)}" aria-describedby="n-err">
      ${genderField('s-gender', 'Your gender', p.gender)}
      <label for="s-theirs">Your partner's name${partnerOf(p) ? ' (plays on this phone)' : ' (plays on their own phone)'}</label><input id="s-theirs" type="text" maxlength="20" autocapitalize="words" value="${esc(partnerOf(p) ? partnerOf(p).name : (app.partnerName || ''))}" aria-describedby="n-err">
      ${genderField('s-partner-gender', "Your partner's gender", partner ? partner.gender : app.partnerGender)}
      <p class="fb bad" id="n-err" role="alert" hidden></p>
      <button class="btn sm" style="margin-top:10px" type="submit">Save names</button></form>
    <div class="sec"><h2>Playing</h2>
    <label>New words a day</label><div class="wrap">${[1, 2, 3, 4, 5].map(n => `<button class="chip ${n === p.goal ? 'right' : ''}" data-a="goal" data-n="${n}">${n}</button>`).join('')}</div>
    <p class="small muted">Changes apply from your next session.</p>
    <label>Final-round style</label><div class="row"><button class="chip ${!p.hardMode ? 'right' : ''}" data-a="hard" data-v="0">Tap a word</button><button class="chip ${p.hardMode ? 'right' : ''}" data-a="hard" data-v="1">Type it (harder)</button></div>
    </div>
    <div class="sec"><h2>Voice</h2><label>Read words aloud</label><div class="row"><button class="chip ${app.voice ? 'right' : ''}" data-a="voice" data-v="1">On</button><button class="chip ${!app.voice ? 'right' : ''}" data-a="voice" data-v="0">Off</button></div>
    ${!canSpeak ? '<p class="small muted">This browser has no built-in voice.</p>' : app.voice ? voiceSettings() : ''}</div>
    <div class="sec"><h2>Partner</h2>
      ${app.profiles.length > 1 ? (ui.confirmRemove ? `<p>This deletes ${esc(partnerOf(p).name)}'s progress on this phone (${nWords(E.stats(partnerOf(p), today()).total)}). Make a backup code first if it might be needed again.</p><div class="row"><button class="btn ghost" data-a="settings">Keep it</button><button class="btn coral" data-a="removeyes">Remove</button></div>`
        : `<p>${esc(partnerOf(p).name)} plays on this phone too.</p><button class="btn ghost sm" data-a="removepartner">Remove ${esc(partnerOf(p).name)} from this phone</button>`)
        : `<p>${esc(app.partnerName || 'Your partner')} plays on their own phone.</p><button class="btn ghost sm" data-a="addpartner">Add partner on this phone instead</button>`}
      <div style="margin-top:10px"><button class="btn blue sm" data-a="linkphones">Link phones (Live Play)</button><button class="btn ghost sm" style="margin-left:8px" data-a="enablepush">Enable Lock-Screen Alerts</button></div>
    </div>
    ${TEST_TOOLS ? `<div class="sec"><h2>Test days</h2><p class="small muted">Prototype only: jump ahead to see words come back as reviews after 1, 3, 7 and 30 days. The test day is <b>${esc(testDate())}</b>, ${off ? `${plural(off, 'day')} ahead of today` : 'the real date'}. The same buttons are on the home screen.</p>
      <div class="wrap">${JUMPS.map(n => `<button class="btn ghost sm" data-a="jump" data-d="${n}">+${plural(n, 'day')}</button>`).join('')}<button class="btn ghost sm" data-a="jump" data-d="0">Real date</button></div></div>` : ''}
    ${backupSection()}
    <div class="sec"><h2>Start over</h2>${ui.confirmReset ? `<p>This erases all progress on this phone, including any kept copies.</p><div class="row"><button class="btn ghost" data-a="settings">Keep it</button><button class="btn coral" data-a="resetyes">Erase</button></div>` : `<button class="btn ghost sm" data-a="reset">Erase all progress</button>`}</div>`;
};

// Backup and restore: one passphrase box serves both. A restore is shown and confirmed before it replaces
// anything, and the progress it replaces is kept so the player can switch back.
function passBox() {
  return `<label for="s-pass">Passphrase (optional)</label>
    <div class="row"><input id="s-pass" type="password" maxlength="200" autocomplete="new-password" autocapitalize="off" autocorrect="off" spellcheck="false" aria-describedby="s-pass-help">
      <button type="button" class="btn ghost sm" style="flex:none;width:auto" data-a="showpass" aria-controls="s-pass" aria-pressed="false">Show</button></div>
    <p class="small muted" id="s-pass-help">${canLock() ? `${MIN_PASS} or more characters. It locks a new code or opens a locked one. The Last Word can't recover a forgotten passphrase.` : 'Locked codes need the phone app or a secure (https) page, so only unlocked codes can be made here.'}</p>`;
}
function restoreBox() {
  const pr = ui.pendingRestore;
  return `<label for="s-restore">Restore from a backup code</label><textarea id="s-restore" rows="3" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false"></textarea>
    <button class="btn ghost sm" style="margin-top:8px" data-a="restore">Restore</button>
    <p class="fb" id="b-msg" role="status" aria-live="polite" hidden></p>
    ${pr ? `<div class="note" id="r-confirm" style="margin-top:12px;color:var(--ink)"><b>${app.profiles.length ? 'Replace the progress on this phone?' : 'Restore this backup?'}</b><br>
      It holds ${pr.profiles.map(q => `${esc(q.name)} (${nWords(E.stats(q, today()).total)})`).join(' and ')}.${app.profiles.length ? " What's here now is kept on this phone, so you can switch back." : ''}
      <div class="row" style="margin-top:10px"><button class="btn ghost sm" data-a="restoreno">Cancel</button><button class="btn coral sm" data-a="restoreyes">${app.profiles.length ? 'Replace' : 'Restore'}</button></div></div>` : ''}`;
}
function backupSection() {
  const when = at => at ? new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : 'earlier';
  const what = { restore: at => `Progress from before your last restore (${when(at)}) is kept on this phone.`,
    repaired: at => `A copy of saved data from before it was repaired (${when(at)}) is kept on this phone.`,
    unreadable: at => `Saved data that couldn't be read (${when(at)}) is kept on this phone.` };
  const kept = KEPT_SLOTS.map(keptCopy).filter(Boolean).map(k => `<div class="note" style="margin-top:12px">${what[k.slot](k.at)}
    ${ui.confirmKept === k.slot ? `<div class="row" style="margin-top:8px"><button class="btn ghost sm" data-a="keptkeep">Keep it</button><button class="btn coral sm" data-a="keptdelyes" data-slot="${k.slot}">Delete it</button></div>`
      : `<div class="row" style="margin-top:8px">${k.slot === 'restore' ? '<button class="btn ghost sm" data-a="keptback">Switch back</button>' : `<button class="btn ghost sm" data-a="keptcopy" data-slot="${k.slot}">Copy it</button>`}<button class="btn ghost sm" data-a="keptdel" data-slot="${k.slot}">Delete it</button></div>`}</div>`).join('');
  return `<div class="sec"><h2>Backup</h2><p class="small muted">Progress is saved only on this device. A backup code moves it to another phone. Keep codes private: an unlocked code shows your words and scores to anyone who has it.</p>
    ${passBox()}
    <button class="btn ghost sm" data-a="backup">Copy backup code</button>
    ${restoreBox()}${kept}</div>`;
}
function backupMsg(text, ok) {
  const el = document.getElementById('b-msg');
  if (!el) { toast(text); return; }
  el.textContent = text; el.className = 'fb ' + (ok ? 'good' : 'bad'); el.hidden = false;
}

// A save that can't be used: nothing is written until the player decides.
V.rescue = () => {
  const newer = !!storageHold && storageHold.kind === 'newer';
  return `<div style="padding:32px 8px"><h2>${newer ? 'This progress needs a newer version of The Last Word' : "The Last Word couldn't read the saved progress"}</h2>
    <p>${newer ? 'It was saved by a newer version of the app. Update The Last Word to keep playing; nothing has been changed.' : 'Nothing has been deleted. Saving is paused, so the saved data stays exactly as it is.'}</p>
    <div class="opts" style="margin-top:14px"><button class="btn" data-a="reload">Try again</button>
      <button class="btn ghost" data-a="rescuecopy">Copy the saved data</button>
      ${newer ? '' : '<button class="btn ghost" data-a="rescuefresh">Start fresh and keep a copy</button>'}</div>
    <p class="small muted" style="margin-top:14px">${newer ? '' : 'The copy stays on this phone, in Settings under Backup, until you delete it. '}Copied data can be pasted into a message to whoever runs this beta, to help recover it.</p></div>`;
};
V.restorenew = () => `<div class="top"><button class="iconbtn" data-a="welcomeback" aria-label="Back">${I.back}</button><h2 style="margin-right:auto">Restore a backup</h2></div>
  <p class="muted">Paste the backup code from your other phone. If it is locked, type its passphrase too.</p>
  ${passBox()}${restoreBox()}`;

V.about = () => topBar('About') + `
  <p>The Last Word is an offline vocabulary game for couples. Everything here, including all 10,000 words, runs on the device. It has no accounts, no ads and no tracking, and progress stays on this device.</p>
  <h2 style="margin-top:20px">Where the words come from</h2>
  <ul class="small">
    <li>Definitions, example sentences, synonyms and word families: Open English WordNet 2024, CC BY 4.0.</li>
    <li>Teaching synonyms at CEFR B1 and below: CEFR-J Vocabulary Profile 1.5, Tono Laboratory, Tokyo University of Foreign Studies.</li>
    <li>Dictionary-word filter: SCOWL word lists by Kevin Atkinson.</li>
    <li>Difficulty ranking: word frequencies from wordfreq.</li>
    <li>Say-it respellings: CMU Pronouncing Dictionary.</li>
    <li>Positive and negative word tags: VADER sentiment lexicon.</li>
    <li>Profanity filter: List of Dirty, Naughty, Obscene and Otherwise Bad Words, CC BY 4.0.</li>
    <li>1,989 example sentences and 1,370 quiz sentences were written fresh for The Last Word.</li>
  </ul>
  <p class="small muted">${webRelease() ? `Web build ${webRelease().slice(0, 7)}` : `Version ${esc(APP_VERSION)}`}${TEST_TOOLS ? ' (prototype, with test tools)' : ''}.</p>
  <p class="small muted">The Last Word is not affiliated with Merriam-Webster or Cambridge. The word list was chosen so that every word is a standard dictionary entry; their definitions are not copied.</p>`;

V.copy = () => '';

// ---------------------------------------------------------------- render
function render() {
  let html = (V[ui.view] || V.home)();
  if (ui.copyFallback) html += `<div style="position:fixed;inset:0;background:rgba(0,0,0,.45);display:grid;place-items:center;z-index:40;padding:16px"><div class="card" style="padding:18px;max-width:440px;width:100%"><h2>Copy this</h2><p class="small muted">Select the text and copy it.</p><textarea id="cfb" rows="5" readonly>${esc(ui.copyFallback)}</textarea><button class="btn" style="margin-top:10px" data-a="closecopy">Done</button></div></div>`;
  root.innerHTML = html;
  const cfb = document.getElementById('cfb'); if (cfb) { cfb.focus(); cfb.select(); }
}

// ---------------------------------------------------------------- session actions
function startDay() {
  const p = P(), s = E.startSession(p, today());
  save();
  if (s.complete) return go('results');
  if (s.phase === 'quiz' && s.quiz) return go('quiz');
  nextCardView();
}
function nextCardView() {
  const p = P(), s = p.today;
  const c = E.nextCard(p, s, DB.length, rng);
  save();
  if (!c) { E.buildQuiz(p, s, rng); save(); return go('quiz'); }
  if (c.lesson) return go('lesson', { lesson: { step: 0 } });
  go('card', { stage: 'front', card: c });
}

const A = {};
A.reload = () => boot();
A.home = () => go('home');
A.who = d => { app.active = Number(d.i); save(); go('home'); };
A.settings = () => go('settings');
A.about = () => go('about');
A.start = () => startDay();
A.say = d => speak(d.w);
A.know = () => { ui.choices = E.definitionChoices(DB, ui.card.id, rng); ui.stage = 'defs'; render(); };
A.dontknow = () => { const p = P(), c = p.today.current; E.answerCard(p, p.today, 'unknown'); save(); if (c.lesson === 'new') speak(DB[c.id][F.word]); go('lesson', { lesson: { step: 0 } }); };
A.def = d => {
  if (ui.stage !== 'defs') return;
  const p = P(), s = p.today, c = ui.card, i = Number(d.i);
  ui.picked = i; ui.right = ui.choices[i] === c.id; ui.stage = 'answered';
  const out = E.answerCard(p, s, ui.right ? 'known' : 'unknown');
  save(); render();
  if (out === 'next') autoT = setTimeout(nextCardView, 900);
};
A.tolesson = () => { const c = P().today.current; if (c.lesson === 'new') speak(DB[c.id][F.word]); go('lesson', { lesson: { step: 0 } }); };
A.syn = d => { ui.lesson.synPick = Number(d.i); render(); };
A.lnext = () => {
  const p = P(), s = p.today, c = s.current, steps = lessonSteps(c, DB[c.id]);
  if (ui.lesson.step < steps.length - 1) { ui.lesson.step++; if (steps[ui.lesson.step] === 'intro') speak(DB[c.id][F.word]); render(); return; }
  E.finishLesson(p, s); save();
  if (s.newDone.length === s.goal && c.lesson === 'new') toast(`${plural(s.goal, 'new word')} learned. Reviews, then the final round.`);
  nextCardView();
};
A.qhint = () => { ui.hint = true; render(); };
function quizAnswer(v) {
  const p = P(), s = p.today, it = s.quiz[s.quizPos], r = DB[it.id];
  const correct = v.trim().toLowerCase() === r[F.ans].toLowerCase() || v.trim().toLowerCase() === r[F.word];
  ui.qitem = it; ui.qres = { v: v.trim(), correct };
  ui.qdone = E.answerQuiz(s, correct);
  save(); render();
  if (correct) autoT = setTimeout(A.qnext, 850);
}
A.qpick = d => quizAnswer(d.v);
A.qnext = () => {
  clearTimeout(autoT);
  const p = P(), s = p.today;
  if (ui.qdone) { E.finishSession(p, s); save(); return go('results'); }
  const bank = ui.bank; go('quiz', { bank });
};

// couple + games actions
A.secret = () => go('secret');
A.peek = () => { ui.peek = true; render(); };
A.mission = d => {
  const p = P(), t = today(), m = E.secretWord(p, t), q = partnerOf(p);
  if (!m || m.status !== 'open' || !['sneaked', 'caught', 'skipped'].includes(d.s)) return;   // each day's word scores once
  m.status = d.s;
  if (d.s === 'sneaked') { p.points += 2; app.couplePoints += 2; }
  if (d.s === 'caught') { if (q) q.points += 2; app.couplePoints += 2; }
  save(); render();
};
A.challenge = () => go('challenge');
A.enter = () => go('enter');
A.copy = d => copyText(d.t);
A.closecopy = () => { ui.copyFallback = null; render(); };
A.cq = d => { const g = ui.g; g.picked = Number(d.i); if (g.choices[g.picked] === g.ids[g.idx]) g.score++; render(); };
A.cqnext = () => { const g = ui.g; g.idx++; g.picked = null; g.choices = null; render(); };

A.duel = () => go('duel');
A.duelgo = d => {
  const ids = myPool(P(), 10).slice(0, 10);
  const own = [0, 1].map(i => new Set(app.profiles[i] ? E.learnedIds(app.profiles[i]) : []));
  ui.g = { names: [d.n0, d.n1], ids, own, round: 0, turn: 0, scores: [0, 0], phase: 'ask', tried: [], choices: null };
  duelRound();
};
function duelRound() {
  const g = ui.g;
  stopTimers();
  if (g.round >= 10) { if (!g.paid) { g.paid = true; app.couplePoints += g.scores[0] + g.scores[1]; save(); } render(); return; }
  g.phase = 'ask'; g.tried = []; g.choices = null;
  g.bonus = g.own[1 - g.turn].has(g.ids[g.round]) && !g.own[g.turn].has(g.ids[g.round]);
  render();
  const end = Date.now() + 10000;
  timer = setInterval(() => {
    const left = end - Date.now(), bar = document.getElementById('tbar');
    if (bar) bar.style.width = Math.max(0, 100 * left / 10000) + '%';
    if (left <= 0) { clearInterval(timer); timer = null; g.phase = 'steal'; render(); }
  }, 200);
}
A.duelpick = d => {
  const g = ui.g, i = Number(d.i), right = g.choices[i] === g.ids[g.round];
  if (g.phase === 'ask') {
    stopTimers();
    if (right) { g.scores[g.turn] += g.bonus ? 2 : 1; g.lastOk = true; g.phase = 'reveal'; }
    else { g.tried.push(i); g.phase = 'steal'; }
  } else if (g.phase === 'steal') {
    if (right) { g.scores[1 - g.turn] += 1; g.lastOk = true; } else { g.tried.push(i); g.lastOk = false; }
    g.phase = 'reveal';
  }
  render();
};
A.duelnext = () => { const g = ui.g; g.round++; g.turn = 1 - g.turn; duelRound(); };

A.match = () => go('match');
A.mword = d => { ui.g.sel = Number(d.id); ui.g.no = null; render(); };
A.mdef = d => {
  const g = ui.g, id = Number(d.id);
  if (g.sel == null) return;
  if (g.sel === id) { g.ok.push(id); g.done++; g.sel = null; g.no = null; if (g.done === g.ids.length) g.end = Date.now(); }
  else { g.no = id; g.misses++; }
  render();
};
A.scramble = () => go('scramble');
A.sletter = d => {
  const g = ui.g; g.built.push(Number(d.i));
  if (g.built.length === g.letters.length) { const w = g.built.map(i => g.letters[i]).join(''); g.result = w === DB[g.ids[g.round]][F.word] ? 'ok' : 'no'; if (g.result === 'ok') g.score++; }
  render();
};
A.sclear = () => { ui.g.built = []; render(); };
A.sgive = () => { ui.g.result = 'no'; render(); };
A.snext = () => { const g = ui.g; g.round++; setScramble(g); render(); };

// ---------------------------------------------------------------- Synonym Sprint (60s)
// Match each word to its everyday (B1 or below) synonym from the word list: the word's own synonym
// plus its 3 prepared wrong answers. 10 points a right answer, +2 per answer in a row (at most +10).
const SPRINT_MS = 60000;
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
V.sprint = () => {
  const g = ui.g, p = P();
  if (!g) return topBar('Synonym Sprint') + `<p class="muted">Match each word to its everyday synonym, as many as you can in 60 seconds. A right answer scores 10, plus 2 for every answer in a row (up to +10). Play solo, or pass the phone between sprints.</p>
    <div class="note">Playing as <b>${esc(profileName(p))}</b>${p.sprintBest ? ` · best ${fmt(p.sprintBest)}` : ''}. Each right answer adds a couple point.</div>
    <button class="btn coral" style="margin-top:14px" data-a="sprintgo">Start 60-second sprint</button>`;
  if (g.done) return topBar('Synonym Sprint') + `<div class="card party"><div class="muted">${esc(g.name)} scored</div><div class="big w">${fmt(g.score)}</div>
    <p class="muted">${plural(g.right, 'right answer')} · best streak ${g.best}${g.newBest ? ' · new personal best' : ''}</p></div>
    ${g.right ? `<p class="fb good">${I.check} +${plural(g.right, 'couple point')}</p>` : ''}
    <button class="btn coral" data-a="sprintgo">Sprint again</button>`;
  const r = DB[g.ids[g.idx]], ms = Math.max(0, g.end - Date.now()), ans = g.picked != null;
  return topBar('Synonym Sprint') + `<div class="vs"><div class="p">Score <b>${fmt(g.score)}</b></div><div class="p">Streak <b>${g.streak}</b></div><div class="p"><b id="sleft" class="${ms <= 10000 ? 't-coral' : ''}">${Math.ceil(ms / 1000)}</b>s</div></div>
    <div class="timer"><i id="tbar" style="width:${100 * ms / SPRINT_MS}%"></i></div>
    <div class="card flash ruled" style="min-height:150px;padding-top:62px"><div class="big w">${esc(r[F.word])}</div></div>
    <div class="syns">${g.choices.map((c, i) => {
      let cls = ''; if (ans && c === r[F.syn]) cls = 'right'; else if (ans && i === g.picked) cls = 'wrong';
      return `<button class="syn ${cls}" data-a="sprintpick" data-i="${i}" aria-keyshortcuts="${i + 1}" ${ans ? 'disabled' : ''}>${esc(cap(c))}${cls === 'right' ? I.check : cls === 'wrong' ? I.x : ''}</button>`;
    }).join('')}</div>
    <button class="btn ghost" style="margin-top:12px" data-a="sprintstop">End sprint</button>`;
};
A.sprint = () => go('sprint');
A.sprintgo = () => {
  const p = P();
  stopTimers();
  const ids = E.sprintPool(DB, app.profiles, p, rng, 60);
  ui.g = { player: app.active, name: profileName(p), ids, idx: 0, score: 0, streak: 0, best: 0, right: 0, picked: null,
    running: true, done: false, end: Date.now() + SPRINT_MS, choices: E.synonymChoices(DB, ids[0], rng) };
  render(); window.scrollTo(0, 0);
  timer = setInterval(sprintTick, 250);       // reads the real clock, so it stays right if the phone slows timers
};
function sprintTick() {
  const g = ui.g;
  if (!g || !g.running) return;
  const ms = g.end - Date.now(), s = document.getElementById('sleft'), bar = document.getElementById('tbar');
  if (s) { s.textContent = Math.max(0, Math.ceil(ms / 1000)); s.classList.toggle('t-coral', ms <= 10000); }
  if (bar) bar.style.width = Math.max(0, 100 * ms / SPRINT_MS) + '%';
  if (ms <= 0) finishSprint('time');
}
A.sprintpick = d => {
  const g = ui.g, i = Number(d.i);
  if (!g || !g.running || g.picked != null || g.choices[i] == null) return;
  const ok = g.choices[i] === DB[g.ids[g.idx]][F.syn];
  g.picked = i;
  if (ok) { g.streak++; g.score += E.sprintPoints(g.streak); g.right++; g.best = Math.max(g.best, g.streak); } else g.streak = 0;
  render();
  autoT = setTimeout(nextSprintWord, ok ? 350 : 750);   // a moment to see the answer, then the next word
};
function nextSprintWord() {
  const g = ui.g;
  autoT = null;
  if (!g || !g.running) return;
  g.idx++;
  if (g.idx >= g.ids.length) {                // ran through the pool: reshuffle, never the same word twice in a row
    const last = g.ids[g.ids.length - 1];
    g.ids = E.shuffle(g.ids, rng);
    if (g.ids.length > 1 && g.ids[0] === last) g.ids.push(g.ids.shift());
    g.idx = 0;
  }
  g.choices = E.synonymChoices(DB, g.ids[g.idx], rng);
  g.picked = null;
  render();
}
A.sprintstop = () => finishSprint('stopped');
// One way out of a sprint (time up, End sprint, or leaving): the player who started it keeps the points.
function finishSprint(reason) {
  const g = ui.g;
  if (!g || !g.running) return;
  clearInterval(timer); clearTimeout(autoT); timer = null; autoT = null;
  g.running = false; g.done = true; g.picked = null;
  const pl = app.profiles[g.player] || P();
  if (g.right) { pl.points += g.right; app.couplePoints += g.right; }
  g.newBest = g.score > 0 && g.score > (pl.sprintBest || 0);
  if (g.newBest) pl.sprintBest = g.score;
  save();
  if (reason !== 'left') render();
}

// ---------------------------------------------------------------- Micro-Story Swap
// Four of the couple's newest words; take turns saying one sentence each and tap a word as it is used.
// All four used: +4 couple points (2 each), paid once per deal.
const storyDef = id => { const d = DB[id][F.def]; return d.length > 90 ? d.slice(0, 87).replace(/\s+\S*$/, '') + '…' : d; };
function storyPlayers() {
  const p = P(), q = partnerOf(p);
  return [{ name: profileName(p), color: p.color }, { name: partnerName(p) === 'your partner' ? 'Partner' : partnerName(p), color: q ? q.color : (p.color === 'blue' ? 'coral' : 'blue') }];
}
function newStory(previous) { return { ids: E.storyWords(DB, app.profiles, P(), rng, previous), used: {}, turn: 0, paid: false }; }
V.story = () => {
  const g = ui.g || (ui.g = newStory(null));
  const pl = storyPlayers(), done = g.ids.every(id => g.used[id]);
  const who = (x, i) => `<div class="p ${i === g.turn ? 'turn' : ''}">${i ? esc(x.name) : ''}<span class="who c-${esc(x.color)}">${esc(x.name.slice(0, 1).toUpperCase())}</span>${i ? '' : esc(x.name)}</div>`;
  return topBar('Micro-Story Swap') + `<p class="muted">Take turns speaking one sentence aloud to build a ridiculous 4-sentence story. Tap each word card as you weave it in!</p>
    <div class="vs">${who(pl[0], 0)}<div class="muted" aria-hidden="true">⇄</div>${who(pl[1], 1)}</div>
    <p aria-live="polite"><b>${esc(pl[g.turn].name)}</b>'s turn: one sentence, then pass.</p>
    <div class="stories">${g.ids.map(id => {
      const used = !!g.used[id];
      return `<button class="story ${used ? 'used' : ''}" data-a="storymark" data-id="${id}" aria-pressed="${used}"><span class="st">${used ? I.check + ' Used' : 'Tap to mark'}</span><span class="w">${esc(DB[id][F.word])}</span><span class="d">${esc(storyDef(id))}</span></button>`;
    }).join('')}</div>
    ${done && g.paid ? `<p class="fb good" role="status">${I.check} Story complete! You both used all 4 words. +4 couple points.</p>` : ''}
    <button class="btn coral" style="margin-top:12px" data-a="storydeal">Deal 4 new words</button>`;
};
A.story = () => go('story');
A.storymark = d => {
  const g = ui.g, id = Number(d.id);
  g.used[id] = !g.used[id];
  g.turn = 1 - g.turn;
  if (!g.paid && g.ids.every(x => g.used[x])) { g.paid = true; app.couplePoints += 4; app.profiles.forEach(x => { x.points += 2; }); save(); }
  render();
};
A.storydeal = () => { ui.g = newStory(ui.g ? ui.g.ids : null); render(); };

// profile + settings actions
A.addpartner = () => go('addpartner');
A.names = () => { go('settings'); const f = document.getElementById('s-mine'); if (f) { f.focus(); f.select(); } };
V.addpartner = () => topBar('Add partner') + `<form id="addp" autocomplete="off" novalidate><label for="a-name">Partner's first name</label><input id="a-name" type="text" maxlength="20" autocapitalize="words" value="${esc(app.partnerName || '')}" aria-describedby="a-err">
  ${genderField('a-gender', "Your partner's gender", app.partnerGender)}<p class="fb bad" id="a-err" role="alert" hidden></p>
  <p class="small muted">They get their own word stream and scoreboard on this phone. Switch players with the coloured letters at the top.</p><button class="btn blue" type="submit">Add</button></form>`;
A.removepartner = () => { ui.confirmRemove = true; render(); };
A.removeyes = () => { const p = P(), q = partnerOf(p); if (!q) return; app.profiles = [p]; app.active = 0; app.partnerName = q.name; app.partnerGender = q.gender || ''; save(); toast(`${profileName(q)} now plays on their own phone`); go('settings'); };
A.goal = d => { P().goal = Number(d.n); save(); render(); };
A.hard = d => { P().hardMode = d.v === '1'; save(); render(); };
A.voice = d => { app.voice = d.v === '1'; save(); render(); };
A.vslow = d => { app.voiceSlow = d.v === '1'; save(); render(); speak('serendipity'); };
A.vtest = () => speak("Here is how your words will sound: serendipity.");
function webRelease() {
  const release = document.querySelector('meta[name="tlw-release"]')?.content || '';
  return /^[a-f0-9]{40}$/.test(release) ? release : '';
}
A.checkupdate = async (d, button) => {
  const status = document.getElementById('update-status');
  const apply = document.getElementById('apply-update');
  status.hidden = false;
  apply.hidden = true;
  const installed = webRelease();
  if (window.Capacitor?.isNativePlatform?.()) {
    status.textContent = 'Update this installed APK by installing a newer signed build.';
    return;
  }
  if (!installed) {
    status.textContent = 'Update checks are available on the published web app.';
    return;
  }
  button.disabled = true;
  status.textContent = 'Checking for updates…';
  try {
    const entry = new URL('./index.html', location.href);
    entry.searchParams.set('check', Date.now());
    const response = await fetch(entry, { cache: 'no-store', signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error('Update check failed');
    const html = await response.text();
    const latest = html.match(/<meta name="tlw-release" content="([a-f0-9]{40})">/)?.[1];
    if (!latest) throw new Error('Release information unavailable');
    if (latest === installed) {
      status.textContent = 'You’re up to date.';
    } else {
      status.textContent = 'An update is available.';
      apply.dataset.release = latest;
      apply.hidden = false;
    }
  } catch {
    status.textContent = 'Couldn’t check for updates. Check your connection and try again.';
  } finally {
    button.disabled = false;
  }
};
A.applyupdate = d => {
  if (!/^[a-f0-9]{40}$/.test(d.release || '')) return;
  if (saveT) writeNow();
  if (saveFailed) {
    document.getElementById('update-status').textContent = 'Back up your progress before opening the update.';
    return;
  }
  const entry = new URL(location.href);
  entry.searchParams.set('release', d.release);
  location.replace(entry);
};
A.jump = d => { if (!TEST_TOOLS) return; const n = Number(d.d); app.dayOffset = n ? (app.dayOffset || 0) + n : 0; save(); toast(n ? `Jumped ahead ${plural(n, 'day')}: ${testDate()}` : 'Back to the real date'); render(); };
A.showpass = (d, t) => {
  const f = document.getElementById('s-pass'); if (!f) return;
  const show = f.type === 'password';
  f.type = show ? 'text' : 'password'; t.textContent = show ? 'Hide' : 'Show'; t.setAttribute('aria-pressed', String(show));
};
A.backup = async (d, btn) => {
  const pass = cleanPass((document.getElementById('s-pass') || {}).value);
  if (pass && Array.from(pass).length < MIN_PASS) { backupMsg(`Use at least ${MIN_PASS} characters for the passphrase, or clear it to make an unlocked code.`, false); return; }
  if (pass && !canLock()) { backupMsg('No code was made: locking needs the phone app or a secure (https) page. Clear the passphrase to make an unlocked code.', false); return; }
  if (btn) btn.disabled = true;
  backupMsg(pass ? 'Locking the code…' : 'Making the code…', true);
  try {
    const code = await makeBackupCode(app, pass);
    backupMsg(pass ? "Locked code made. Keep the passphrase somewhere safe: The Last Word can't recover it." : 'Code made. Keep it private: anyone with it can see your words and scores.', true);
    copyText(code);
  } catch (e) { backupMsg("Couldn't make a backup code on this device.", false); }
  finally { if (btn) btn.disabled = false; }
};
A.restore = async (d, btn) => {
  const text = ((document.getElementById('s-restore') || {}).value || '').trim(), pass = cleanPass((document.getElementById('s-pass') || {}).value);
  if (!text) { backupMsg('Paste a backup code into the box first.', false); return; }
  if (text.length > MAX_CODE) { backupMsg('That is too long to be a The Last Word backup code.', false); return; }
  if (btn) btn.disabled = true;
  backupMsg('Opening the code…', true);
  let json = null;
  try { json = await readBackupCode(text, pass); } catch (e) { backupMsg(restoreError(e && e.message), false); return; } finally { if (btn) btn.disabled = false; }
  const r = readState(json);
  if (r.problem === 'newer') { backupMsg('This code was made by a newer version of The Last Word. Update the app, then restore it.', false); return; }
  if (!r.state || !r.state.profiles.length) { backupMsg(restoreError(), false); return; }
  ui.pendingRestore = r.state; render();
  const c = document.getElementById('r-confirm'); if (c && c.scrollIntoView) c.scrollIntoView({ block: 'center' });
};
A.restoreno = () => { ui.pendingRestore = null; render(); };
A.restoreyes = () => {
  const next = ui.pendingRestore; if (!next) return;
  if (app.profiles.length && !keepCopy('restore', JSON.stringify(app))) { toast("Couldn't keep a copy of the current progress, so nothing was replaced."); return; }
  app = next; writeNow(); toast('Progress restored'); go('home');
};
A.keptback = () => {
  const k = keptCopy('restore'); if (!k) return;
  const r = readState(k.text);
  if (!r.state || !r.state.profiles.length) { toast("That copy couldn't be read."); return; }
  const now = JSON.stringify(app);
  app = r.state; keepCopy('restore', now); writeNow(); toast('Switched back. The progress you had a moment ago is kept instead.'); go('home');
};
A.keptcopy = d => { if (!KEPT_SLOTS.includes(d.slot)) return; const k = keptCopy(d.slot); if (k) copyText(k.text); };
A.keptdel = d => { if (KEPT_SLOTS.includes(d.slot)) { ui.confirmKept = d.slot; render(); } };
A.keptdelyes = d => { if (KEPT_SLOTS.includes(d.slot)) dropKept(d.slot); ui.confirmKept = null; render(); };
A.keptkeep = () => { ui.confirmKept = null; render(); };
A.welcomerestore = () => go('restorenew');
A.welcomeback = () => go('welcome', { goal: 3 });
A.rescuecopy = () => { if (storageHold) copyText(storageHold.text); };
A.rescuefresh = () => {
  if (!storageHold || storageHold.kind !== 'unreadable') return;
  if (!keepCopy('unreadable', storageHold.text)) { toast("Couldn't keep a copy, so nothing was changed."); return; }
  storageHold = null; app = fresh(); writeNow(); go('welcome', { goal: 3 });
};
A.reset = () => { ui.confirmReset = true; render(); };
A.resetyes = () => { app = fresh(); KEPT_SLOTS.forEach(dropKept); writeNow(); go('welcome', { goal: 3 }); };
A.wgoal = d => {
  ui.goal = Number(d.n);
  const fields = ['w-name', 'w-gender', 'w-partner', 'w-partner-gender'];
  const values = fields.map(id => document.getElementById(id).value);
  const samePhone = document.getElementById('w-same').checked;
  render();
  fields.forEach((id, i) => { document.getElementById(id).value = values[i]; });
  document.getElementById('w-same').checked = samePhone;
};

// ---------------------------------------------------------------- events
root.addEventListener('click', e => {
  const t = e.target.closest('[data-a]');
  if (!t || t.disabled) return;
  const fn = A[t.dataset.a];
  if (fn) { e.preventDefault(); fn(t.dataset, t, e); }
});
root.addEventListener('submit', e => {
  e.preventDefault();
  const id = e.target.id, val = sel => (document.getElementById(sel) || {}).value || '';
  if (id === 'welcome') {
    const name = cleanName(val('w-name')), partner = cleanName(val('w-partner')), same = document.getElementById('w-same').checked;
    const bad = nameProblem(name, partner);
    if (bad) { formError('w-err', bad[1], bad[0] === 'mine' ? 'w-name' : 'w-partner'); return; }
    app = fresh();
    app.profiles.push(E.newProfile(name, 'coral', ui.goal || 3, val('w-gender')));
    if (same) app.profiles.push(E.newProfile(partner, 'blue', ui.goal || 3, val('w-partner-gender')));
    else {
      app.partnerName = partner;
      app.partnerGender = val('w-partner-gender');
    }
    save(); go('home');
  } else if (id === 'names') {
    const p = P(), q = partnerOf(p), mine = cleanName(val('s-mine')), theirs = cleanName(val('s-theirs'));
    const bad = nameProblem(mine, theirs);
    if (bad) { formError('n-err', bad[1], bad[0] === 'mine' ? 's-mine' : 's-theirs'); return; }
    p.name = mine;
    p.gender = val('s-gender');
    if (q) {
      q.name = theirs;
      q.gender = val('s-partner-gender');
    } else {
      app.partnerName = theirs;
      app.partnerGender = val('s-partner-gender');
    }
    save(); toast('Names and titles saved'); render();
  } else if (id === 'addp') {
    const name = cleanName(val('a-name')), bad = nameProblem(P().name, name);
    if (bad) { formError('a-err', bad[0] === 'theirs' && name ? bad[1] : "Please enter your partner's first name.", 'a-name'); return; }
    app.profiles.push(E.newProfile(name, 'blue', P().goal, val('a-gender')));
    app.partnerName = '';
    app.partnerGender = '';
    save(); go('home');
  } else if (id === 'qtype') quizAnswer(val('q-in'));
  else if (id === 'enter') {
    const code = val('e-in'), dec = E.decodeChallenge(code, DB.length);
    if (!dec) { ui.err = "That code doesn't look right. Check for a missing letter."; render(); return; }
    ui.g = { code, ids: dec.ids, idx: 0, score: 0, picked: null, choices: null }; ui.err = null; render();
  } else if (id === 'reply') {
    const p = P(), r = E.decodeReply(val('r-in'), p.lastChallenge), seen = E.normalizeCode(val('r-in')).replace(/^RE/, '');
    if (!r) { ui.replyMsg = "That reply code doesn't look right."; ui.replyOk = false; }
    else {
      const counted = (p.countedReplies || []).includes(seen);        // a reply code adds couple points once
      ui.replyMsg = `${partnerName(p)} scored ${r.score} of ${r.total}${r.matches === false ? ' (on an older challenge)' : ''}.${counted ? ' This reply was already counted.' : ''}`; ui.replyOk = true;
      if (!counted) { p.countedReplies = (p.countedReplies || []).concat(seen).slice(-50); app.couplePoints += r.score; save(); }
    }
    render();
  } else if (id === 'catch') {
    const p = P(), q = partnerOf(p), qm = q && E.secretWord(q, today()), guess = val('c-guess').trim().toLowerCase();
    if (!qm || qm.status !== 'open') { render(); return; }
    if (guess && guess === DB[qm.id][F.word]) { qm.status = 'caught'; p.points += 2; app.couplePoints += 2; ui.catchMsg = `Caught it! ${q.name}'s word was ${DB[qm.id][F.word]}. +2 for you.`; ui.catchOk = true; }
    else { ui.catchMsg = 'Not their word. Keep listening.'; ui.catchOk = false; }
    save(); render();
  }
});
root.addEventListener('input', e => {
  const id = e.target.id;
  if (id === 'w-name' || id === 'w-partner' || id === 's-mine' || id === 's-theirs' || id === 'a-name') {
    e.target.removeAttribute('aria-invalid');
    const box = e.target.form && e.target.form.querySelector('.fb.bad'); if (box) box.hidden = true;
  }
});
root.addEventListener('change', e => {
  if (e.target.id === 's-voice') { app.voiceURI = e.target.value; save(); speak('serendipity'); }
});
document.addEventListener('keydown', e => {
  if (ui.view === 'card' && ui.stage === 'front') { if (e.key === 'ArrowRight' || e.key === 'k') A.know(); else if (e.key === 'ArrowLeft' || e.key === 'd') A.dontknow(); }
  else if ((ui.view === 'card' && ui.stage === 'defs') && '1234'.includes(e.key)) A.def({ i: Number(e.key) - 1 });
  else if (ui.view === 'sprint' && ui.g && ui.g.running && /^[1-4]$/.test(e.key)) A.sprintpick({ i: Number(e.key) - 1 });
});

// ---------------------------------------------------------------- boot
async function boot() {
  go('loading', { msg: 'Unpacking 10,000 words…' });
  try {
    const res = await fetch('words.json');
    if (!res.ok) throw new Error('HTTP ' + res.status);
    let text;
    if (res.body && res.body.getReader) {
      const reader = res.body.getReader(), parts = []; let got = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value); got += value.length;
        const el = root.querySelector('p'); if (el) el.textContent = `Unpacking 10,000 words… ${(got / 1e6).toFixed(1)} MB`;
      }
      const all = new Uint8Array(got); let o = 0; for (const p of parts) { all.set(p, o); o += p.length; }
      text = new TextDecoder().decode(all);
    } else text = await res.text();
    const data = JSON.parse(text);
    data.shift(); // drop the metadata row
    DB = data;
  } catch (err) {
    go('error', { msg: 'The word file did not load (' + err.message + ').' });
    return;
  }
  const loaded = await loadSaved();
  storageHold = loaded.hold || null;
  if (storageHold) { app = fresh(); go('rescue'); return; }
  app = loaded.state || fresh();
  if (app.profiles.length) save();                // brings both stored copies up to date, repairs included
  if (loaded.repaired) toast('Some saved progress was damaged and has been repaired.');
  if (!app.profiles.length) go('welcome', { goal: 3 }); else go('home');
}
let start = () => boot();
start();
}
