(function () {
  'use strict';

  const SUPABASE_URL = 'https://abfqqrxcxmyzianhvrfc.supabase.co';
  const SUPABASE_KEY = 'sb_publishable_3EimreL7piGk7Z1gG65MAw_9mFJve24';
  const VAPID_PUBLIC = 'BOaoCWhunV5X8MzioM2oeJ2VVFSr8qXVdvZ_DnllKUFFvBo3e6ehGlqpC5obO01JQ7O7GL5d_Ir5n6v6V5yMCd0';
  const CFG_KEY = 'tlw_live_cfg_v1';

  const origFetch = window.fetch.bind(window);

  function loadCfg() {
    try { return JSON.parse(localStorage.getItem(CFG_KEY) || '{}'); } catch (e) { return {}; }
  }

  async function roomHashOf(code) {
    const clean = String(code || '').trim().toUpperCase();
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('tlw-room:' + clean));
    return Array.from(new Uint8Array(buf)).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
  }

  function urlB64ToUint8(b64) {
    const pad = '='.repeat((4 - b64.length % 4) % 4);
    const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }

  async function syncSubscription(promptUser) {
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      if (promptUser) alert('Lock-screen alerts on iPhone require opening The Last Word from your Home Screen icon (iOS 16.4+).');
      return;
    }
    const cfg = loadCfg();
    if (!cfg.roomCode || !cfg.deviceId) {
      if (promptUser) alert('Link your two phones first under Settings -> Link phones (Live Play).');
      return;
    }
    try {
      let perm = Notification.permission;
      if (perm === 'default' && promptUser) perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        if (promptUser) alert('Notifications are blocked. Allow them in iPhone Settings -> Notifications -> The Last Word.');
        return;
      }
      await navigator.serviceWorker.register('./sw.js');
      const reg = await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlB64ToUint8(VAPID_PUBLIC)
        });
      }
      const rh = await roomHashOf(cfg.roomCode);
      await origFetch(SUPABASE_URL + '/rest/v1/push_subscriptions?on_conflict=room_hash,device_id', {
        method: 'POST',
        headers: {
          'apikey': SUPABASE_KEY,
          'Authorization': 'Bearer ' + SUPABASE_KEY,
          'Content-Type': 'application/json',
          'Prefer': 'resolution=merge-duplicates',
          'x-room-hash': rh
        },
        body: JSON.stringify({
          room_hash: rh,
          device_id: cfg.deviceId,
          subscription: sub.toJSON(),
          updated_at: new Date().toISOString()
        })
      });
      if (promptUser) alert('Lock-screen alerts are enabled on this phone!');
    } catch (e) {
      if (promptUser) alert('Could not enable alerts: ' + e.message);
    }
  }

  // Trigger send-push whenever a new Live Challenge or Story turn is sent
  window.fetch = function (input, init) {
    const resP = origFetch(input, init);
    try {
      const url = typeof input === 'string' ? input : (input && input.url) || '';
      const method = (init && init.method ? init.method : 'GET').toUpperCase();
      const bodyStr = init && typeof init.body === 'string' ? init.body : '';
      if (url.indexOf('/rest/v1/live_challenges') !== -1 && (method === 'POST' || (method === 'PATCH' && bodyStr.indexOf('"payload"') !== -1))) {
        resP.then(async function (res) {
          if (!res.ok) return;
          const cfg = loadCfg();
          if (!cfg.roomCode || !cfg.deviceId) return;
          const rh = await roomHashOf(cfg.roomCode);
          origFetch(SUPABASE_URL + '/functions/v1/send-push', {
            method: 'POST',
            headers: {
              'apikey': SUPABASE_KEY,
              'Authorization': 'Bearer ' + SUPABASE_KEY,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({
              room_hash: rh,
              sender_id: cfg.deviceId,
              title: 'The Last Word',
              body: 'New Live Challenge! Tap to play.'
            })
          }).catch(function () {});
        }).catch(function () {});
      }
    } catch (e) {}
    return resP;
  };

  document.addEventListener('click', function (e) {
    const btn = e.target && e.target.closest ? e.target.closest('[data-a="enablepush"]') : null;
    if (btn) {
      e.preventDefault();
      e.stopImmediatePropagation();
      syncSubscription(true);
    }
  }, true);

  window.addEventListener('DOMContentLoaded', function () {
    syncSubscription(false);
  });
})();