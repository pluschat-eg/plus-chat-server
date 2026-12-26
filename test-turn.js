// اختبارات تبديل مزود TURN — بيانات وهمية بس، مفيش أسرار حقيقية.
const { createTurn } = require('./turn');
let passed = 0, failed = 0;
function check(name, ok, extra) {
  if (ok) { passed++; console.log('ok -', name); }
  else { failed++; console.log('FAIL -', name, extra || ''); }
}
(async () => {
  let t = createTurn({});
  let ice = await t.iceServers();
  check('no provider = STUN only', !t.configured && !ice.turnConfigured
    && ice.iceServers.every(s => s.urls[0].startsWith('stun:')), ice);

  t = createTurn({ EXPRESSTURN_USERNAME: 'user-x', EXPRESSTURN_PASSWORD: 'pass-x' });
  ice = await t.iceServers();
  const entry = ice.iceServers.find(s => s.username === 'user-x');
  check('ExpressTURN auto-selected', t.configured && t.provider === 'expressturn'
    && ice.turnConfigured && entry && entry.credential === 'pass-x', ice);
  check('ExpressTURN defaults UDP+TCP 3478', entry && entry.urls.join(',')
    === 'turn:free.expressturn.com:3478?transport=udp,turn:free.expressturn.com:3478?transport=tcp', entry);

  t = createTurn({ TURN_PROVIDER: 'express-turn',
    EXPRESSTURN_USERNAME: 'u', EXPRESSTURN_CREDENTIAL: 'c',
    EXPRESSTURN_URLS: 'turn:relay.example:3478?transport=udp, turn:relay.example:3478?transport=udp, https://bad.example' });
  ice = await t.iceServers();
  check('ExpressTURN custom URLs validated/deduped', t.provider === 'expressturn'
    && ice.iceServers.at(-1).urls.length === 1
    && ice.iceServers.at(-1).credential === 'c', ice);

  t = createTurn({ TURN_PROVIDER: 'expressturn',
    TURN_URLS: 'turn:static.example:3478', TURN_USERNAME: 'su', TURN_CREDENTIAL: 'sc' });
  ice = await t.iceServers();
  check('explicit provider never falls back silently', !t.configured && t.configError
    && ice.turnConfigError && !JSON.stringify(ice).includes('static.example'), ice);

  t = createTurn({ TURN_PROVIDER: 'static',
    EXPRESSTURN_USERNAME: 'eu', EXPRESSTURN_PASSWORD: 'ep',
    TURN_URLS: 'turns:static.example:5349?transport=tcp',
    TURN_USERNAME: 'su', TURN_CREDENTIAL: 'sc' });
  ice = await t.iceServers();
  check('switch to static by env only', t.provider === 'static'
    && JSON.stringify(ice).includes('static.example')
    && !JSON.stringify(ice).includes('expressturn.com'), ice);

  t = createTurn({ TURN_PROVIDER: 'none',
    EXPRESSTURN_USERNAME: 'eu', EXPRESSTURN_PASSWORD: 'ep' });
  check('provider none disables TURN', !t.configured && t.provider === '');

  t = createTurn({ TURN_PROVIDER: 'unknown-provider' });
  ice = await t.iceServers();
  check('invalid provider reported, STUN only', !t.configured && t.configError
    && ice.turnConfigError && !ice.turnConfigured, ice);

  console.log(`RESULT: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
