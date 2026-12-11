// No third-party runtime dependencies. Never log device tokens or subscription URLs.
const utf8 = value => new TextEncoder().encode(value);
const encode = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes)))
  .replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
const json = value => encode(utf8(JSON.stringify(value)));
const now = () => Math.floor(Date.now() / 1000);

async function jwt(alg, key, claims) {
  const message = json({ typ: 'JWT', alg }) + '.' + json(claims);
  const algorithm = alg === 'ES256' ? {name:'ECDSA', hash:'SHA-256'} : 'RSASSA-PKCS1-v1_5';
  const signature = await crypto.subtle.sign(algorithm, key, utf8(message));
  return message + '.' + encode(signature);
}

async function webPush(endpoint, env) {
  const url = new URL(endpoint);
  if (url.protocol !== 'https:' || url.port || url.username || url.password ||
      !/^(fcm\.googleapis\.com|([a-z0-9-]+\.)*push\.apple\.com)$/.test(url.hostname)) {
    throw new Error('Invalid endpoint');
  }
  const jwk = JSON.parse(env('LIVE_VAPID_JWK'));
  const key = await crypto.subtle.importKey('jwk', jwk, {name:'ECDSA', namedCurve:'P-256'}, false, ['sign']);
  const token = await jwt('ES256', key, {aud:url.origin, exp:now()+3600, sub:env('LIVE_CONTACT')});
  const publicKey = await crypto.subtle.importKey('jwk',
    {kty:'EC', crv:'P-256', x:jwk.x, y:jwk.y}, {name:'ECDSA', namedCurve:'P-256'}, true, ['verify']);
  const raw = encode(await crypto.subtle.exportKey('raw', publicKey));
  // RFC 8030 permits a zero-length push. The worker supplies the fixed message.
  return fetch(url, { method:'POST', redirect:'error', body:new Uint8Array(0),
    headers:{Authorization:'vapid t=' + token + ', k=' + raw, TTL:'1800', Urgency:'high'} });
}

async function firebaseAuth(env) {
  const account = JSON.parse(env('LIVE_FIREBASE'));
  const pem = account.private_key.replace(/-----[^-]+-----|\s/g, '');
  const key = await crypto.subtle.importKey('pkcs8', Uint8Array.from(atob(pem), c => c.charCodeAt(0)),
    {name:'RSASSA-PKCS1-v1_5', hash:'SHA-256'}, false, ['sign']);
  const aud = 'https://oauth2.googleapis.com/token';
  const assertion = await jwt('RS256', key, {iss:account.client_email, aud, iat:now(), exp:now()+3600,
    scope:'https://www.googleapis.com/auth/firebase.messaging'});
  const response = await fetch(aud, { method:'POST', redirect:'error', body:new URLSearchParams({
    grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion
  }) });
  if (!response.ok) throw new Error('OAuth failed');
  return {project:account.project_id, token:(await response.json()).access_token};
}

async function androidPush(target, auth) {
  const {project, token} = await auth;
  return fetch('https://fcm.googleapis.com/v1/projects/' + encodeURIComponent(project) + '/messages:send', {
    method:'POST', redirect:'error',
    headers:{Authorization:'Bearer ' + token, 'Content-Type':'application/json'},
    body:JSON.stringify({message:{token:target,
      notification:{title:'The Last Word', body:'You have a new Live Play invitation.'},
      android:{priority:'high', ttl:'1800s', notification:{tag:'live-invite', sound:'default'}}
    }})
  });
}

export async function handle(request, env) {
  const hook = env('LIVE_HOOK');
  if (request.method !== 'POST' || !hook || hook.length < 32 || request.headers.get('x-live-hook') !== hook)
    return new Response(null, {status:403});
  const data = await request.json().catch(() => null);
  if (!Array.isArray(data?.targets) || data.targets.length > 6 ||
      !Number.isFinite(data.sent) || Math.abs(now()-data.sent) > 120)
    return new Response(null, {status:400});
  let auth;
  const results = await Promise.allSettled(data.targets.map(async target => {
    const response = target.startsWith('https://') ? await webPush(target, env) :
      await androidPush(target, auth ||= firebaseAuth(env));
    await response.body?.cancel();
    return response.status;
  }));
  const statuses = results.map(result => result.status === 'fulfilled' ? result.value : 0);
  if (statuses.some(code => code < 200 || code >= 300)) console.warn('Push delivery statuses', statuses);
  return Response.json({statuses});
}
