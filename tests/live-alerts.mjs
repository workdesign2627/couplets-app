import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {generateKeyPairSync} from 'node:crypto';
import {handle} from '../supabase/functions/live-alert/delivery.mjs';

const pair = generateKeyPairSync('ec', {namedCurve:'prime256v1'});
const rsa = generateKeyPairSync('rsa', {modulusLength:2048});
const vars = {
  LIVE_HOOK: crypto.randomUUID(),
  LIVE_VAPID_JWK: JSON.stringify(pair.privateKey.export({format:'jwk'})),
  LIVE_CONTACT: 'mailto:test@example.org',
  LIVE_FIREBASE: JSON.stringify({project_id:'example',client_email:'test@example.org',
    private_key:rsa.privateKey.export({format:'pem',type:'pkcs8'})})
};
const sent = Math.floor(Date.now()/1000);
const request = (targets, hook=vars.LIVE_HOOK, time=sent) => handle(new Request('https://example.org', {
  method:'POST', headers:{'x-live-hook':hook}, body: JSON.stringify({targets,sent:time})
}), name => vars[name]);
const calls = [];
globalThis.fetch = async (url, options) => {
  calls.push({url:String(url), ...options});
  if (String(url).includes('oauth2')) return Response.json({access_token:'stub'});
  return new Response(null, {status:201});
};
assert.equal((await request([], 'wrong')).status,403);
assert.equal((await request([], undefined, sent-150)).status,400);
assert.deepEqual((await (await request(['https://push.apple.com.evil.test/'])).json()).statuses,[0]);
assert.equal(calls.length,0);
const endpoints = ['https://web.push.apple.com/example','https://fcm.googleapis.com/fcm/send/example','android_token'];
assert.deepEqual((await (await request(endpoints)).json()).statuses,[201,201,201]);
for (const url of endpoints.slice(0,2)) {
  const call = calls.find(c => c.url === url);
  assert.equal(call.body.length,0);
  const [header,payload,sig] = call.headers.Authorization.split('t=')[1].split(',')[0].split('.');
  assert.equal(JSON.parse(Buffer.from(payload,'base64url')).aud,new URL(url).origin);
  assert(await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},
    pair.publicKey.toCryptoKey({name:'ECDSA',namedCurve:'P-256'},true,['verify']),
    Buffer.from(sig,'base64url'),Buffer.from(header+'.'+payload)));
}
const message = JSON.parse(calls.find(c=>c.url.endsWith('messages:send')).body).message;
assert.equal(message.token,'android_token');
assert.equal(message.android.ttl,'1800s');

const handlers = {};
const scope = 'https://example.org/couplets-app/';
let opened, notice, pending;
const self = {addEventListener:(name,cb)=>handlers[name]=cb,
  registration:{scope, showNotification:(title,options)=>{notice=options;}},
  clients:{matchAll:async()=>[{url:'https://example.org/other/'}],openWindow:url=>{opened=url;}}};
const source = name => readFileSync(new URL('../www/'+name,import.meta.url),'utf8');
vm.runInNewContext(source('push-sw.js'),{self,URL});
const event = {waitUntil:p=>{pending=p;},notification:{close(){}}};
handlers.push(event);
await pending;
assert.equal(notice.icon,scope+'assets/icon.png');
handlers.notificationclick(event);
await pending;
assert.equal(opened,scope);
let focused = false, signal;
self.clients.matchAll = async()=>[{url:scope,focus:()=>{focused=true;},postMessage:m=>{signal=m;}}];
handlers.notificationclick(event);
await pending;
assert(focused && signal==='check-live-invites');

const button = {}, status = {}, records = [], store = new Map();
const area = {querySelector:s=>s==='p'?status:button};
let prompted = 0, removed = false;
const manager = {getSubscription:async()=>({endpoint:endpoints[0],unsubscribe:()=>{removed=true;}})};
const worker = {addEventListener(){},register:async()=>{},ready:Promise.resolve({pushManager:manager}),
  getRegistration:async()=>({pushManager:manager})};
const Notification = {requestPermission:async()=>{prompted++;return 'granted';}};
const window = {PushManager:{},Notification};
vm.runInNewContext(source('push.js'), {window,Notification,crypto,navigator:{serviceWorker:worker},
  document:{getElementById:()=>area,addEventListener(){}},
  localStorage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)}});
const ui = window.setupLiveAlerts({deviceId:'test-device',roomCode:'private'},async()=>({roomHash:'hash'}),
  async (path,room,options)=>records.push(JSON.parse(options.body)),()=>{});
ui.render();
assert.equal(prompted,0);
await button.onclick();
assert.equal(prompted,1);
assert.equal(records[0].destination,endpoints[0]);
await ui.beforeRelink();
assert.equal(records[1].destination,null);
assert.equal(records[0].capability,records[1].capability);
assert(removed && !store.size);
console.log('Push routing, authentication, VAPID, FCM, tap handling, opt-in and relinking passed.');
