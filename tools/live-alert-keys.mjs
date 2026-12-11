// Run locally once in a private terminal. Never run this in CI or record its output.
import {generateKeyPairSync, randomBytes} from 'node:crypto';
const {privateKey} = generateKeyPairSync('ec', {namedCurve:'prime256v1'});
const jwk = privateKey.export({format:'jwk'});
const raw = Buffer.concat([Buffer.of(4), Buffer.from(jwk.x,'base64url'), Buffer.from(jwk.y,'base64url')]);
console.log('live_vapid_public=' + raw.toString('base64url'));
console.log('LIVE_VAPID_JWK=' + JSON.stringify(jwk));
console.log('LIVE_HOOK=' + randomBytes(32).toString('hex'));
