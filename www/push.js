(function () {
  'use strict';
  const key = 'tlw_push_v1';
  const native = window.Capacitor?.isNativePlatform?.();
  const android = native && window.Capacitor.Plugins.LiveAlerts;
  const web = !native && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  let busy = false;

  window.setupLiveAlerts = function (cfg, getRoomCrypto, sbFetch, poll) {
    function saved() {
      try { return JSON.parse(localStorage.getItem(key) || 'null'); }
      catch { return null; }
    }
    const rpc = (room, data) => sbFetch('rpc/set_live_alert', room, {
      method: 'POST', body: JSON.stringify(data)
    });

    async function update(enable, prompt) {
      if (busy) throw new Error('Please wait for the current update.');
      busy = true;
      try {
        const previous = saved();
        const secret = previous?.secret || localStorage.getItem(key + '_pending') || crypto.randomUUID();
        const roomCode = cfg.roomCode;
        let target = null;
        let subscription;
        if (enable && native) {
          if (!android) throw new Error('Use the Chrome web app for alerts on this build.');
          target = (await android.registerDevice({ prompt })).token;
        } else if (enable) {
          if (!web) throw new Error('Open the app from your Home Screen on iOS 16.4+ or use Chrome on Android.');
          // iOS requires the permission request directly inside the tap handler.
          const permission = prompt ? await Notification.requestPermission() : Notification.permission;
          if (permission !== 'granted') throw new Error('Allow notifications in device settings, then try again.');
          await navigator.serviceWorker.register('./push-sw.js');
          const manager = (await navigator.serviceWorker.ready).pushManager;
          subscription = await manager.getSubscription();
          if (!subscription && prompt) {
            const publicKey = await sbFetch('rpc/live_alert_key', (await getRoomCrypto(roomCode)).roomHash, {method:'POST', body:'{}'});
            if (!/^[A-Za-z0-9_-]{87}$/.test(publicKey)) throw new Error('Web alerts need server setup.');
            const bytes = atob(publicKey.replace(/-/g, '+').replace(/_/g, '/') + '=');
            subscription = await manager.subscribe({ userVisibleOnly: true,
              applicationServerKey: Uint8Array.from(bytes, c => c.charCodeAt(0)) });
          }
          if (!subscription) throw new Error('Please turn alerts on again.');
          target = subscription.endpoint;
        }
        const room = (await getRoomCrypto(roomCode)).roomHash;
        if (enable && !previous) localStorage.setItem(key + '_pending', secret);
        await rpc(room, { device: cfg.deviceId, capability: secret, destination: target });
        if (enable) {
          localStorage.setItem(key, JSON.stringify({secret, target, checked: Date.now()}));
        } else {
          localStorage.removeItem(key);
          localStorage.removeItem(key + '_pending');
          if (web) {
            const reg = await navigator.serviceWorker.getRegistration('./push-sw.js');
            await (await reg?.pushManager.getSubscription())?.unsubscribe();
          }
          if (android) await android.disable();
        }
      } finally {
        busy = false;
      }
    }

    function render() {
      const area = document.getElementById('tlw-alerts');
      if (!area) return;
      const on = !!saved();
      area.innerHTML = '<p class="small muted" role="status"></p><button class="btn ghost sm"></button>';
      const status = area.querySelector('p');
      const button = area.querySelector('button');
      const blocked = web && Notification.permission === 'denied';
      status.textContent = blocked ? 'Notifications are blocked in device settings.' :
        on ? 'Live Play alerts enabled on this device.' : 'Get a private lock-screen alert for new invitations.';
      button.textContent = on ? 'Turn off alerts' : 'Turn on alerts';
      button.onclick = async () => {
        button.disabled = true;
        try {
          await update(!on, true);
          render();
        } catch (e) {
          status.textContent = e.message.startsWith('Supabase') ? 'Could not save alerts. Check the server setup.' : e.message;
          button.disabled = false;
        }
      };
    }

    if (web) navigator.serviceWorker.addEventListener('message', e => {
      if (e.data === 'check-live-invites') poll(false);
    });
    async function refresh() {
      const state = saved();
      if (!state || !cfg.roomCode || busy) return;
      try {
        const target = native ? (await android.registerDevice({prompt:false})).token :
          (await (await navigator.serviceWorker.getRegistration('./push-sw.js'))?.pushManager.getSubscription())?.endpoint;
        if (target !== state.target || Date.now() - state.checked > 86400000) await update(true, false);
      } catch { /* Retry on resume. Live Play polling remains independent. */ }
    }
    refresh();
    document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
    return {render, beforeRelink: async () => {
      if (busy) throw new Error('Please wait for the alert update.');
      if (saved() || localStorage.getItem(key + '_pending')) await update(false, false);
    }};
  };
})();
