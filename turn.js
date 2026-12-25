// بلس شات — خوادم ICE (STUN/TURN) للمكالمات
// STUN العام دايمًا موجود كاحتياطي. TURN بيتهيأ من متغيرات البيئة بس
// (مفيش أي سر في الكود) وبأي طريقة من دول، بالأولوية:
//  1) Cloudflare Realtime TURN: CLOUDFLARE_TURN_KEY_ID + CLOUDFLARE_TURN_KEY_API_TOKEN
//     (أو TURN_KEY_ID + TURN_KEY_API_TOKEN) — السيرفر بيولّد بيانات
//     مؤقتة قصيرة العمر لكل مستخدم مصادق، والمفتاح نفسه ما بيطلعش بره.
//  2) Metered Open Relay: METERED_TURN_API_KEY + METERED_APP_NAME
//     — السيرفر بيجيب iceServers من REST API بتاعهم وبيخزنها مؤقتًا.
//  3) TURN ثابت عام: TURN_URLS (مفصولة بفواصل) + TURN_USERNAME + TURN_CREDENTIAL.
// لو مفيش TURN مهيأ، المكالمات بتشتغل بـSTUN بس: بتنجح غالبًا على نفس
// الشبكة أو NAT بسيط، وقد تفشل بين شبكات مختلفة (Wi-Fi و4G مثلًا).
const STUN_SERVERS = [
  { urls: ['stun:stun.cloudflare.com:3478'] },
  { urls: ['stun:stun.l.google.com:19302'] }
];

function createTurn(env) {
  env = env || process.env;
  const cfKeyId = env.CLOUDFLARE_TURN_KEY_ID || env.TURN_KEY_ID || '';
  const cfToken = env.CLOUDFLARE_TURN_KEY_API_TOKEN || env.TURN_KEY_API_TOKEN || '';
  const meteredKey = env.METERED_TURN_API_KEY || '';
  const meteredApp = env.METERED_APP_NAME || '';
  const staticUrls = String(env.TURN_URLS || '').split(',')
    .map(s => s.trim()).filter(Boolean);
  const staticUser = env.TURN_USERNAME || '';
  const staticCred = env.TURN_CREDENTIAL || '';
  // عناوين بديلة للاختبارات بس (محاكاة محلية)؛ في الإنتاج مش بتتضبط
  const cfBase = (env.CLOUDFLARE_TURN_API_BASE || 'https://rtc.live.cloudflare.com')
    .replace(/\/$/, '');
  const meteredBase = (env.METERED_TURN_API_BASE || '').replace(/\/$/, '');

  const configured = !!((cfKeyId && cfToken) || (meteredKey && meteredApp)
    || (staticUrls.length && staticUser && staticCred));
  const provider = (cfKeyId && cfToken) ? 'cloudflare'
    : (meteredKey && meteredApp) ? 'metered'
    : (staticUrls.length && staticUser && staticCred) ? 'static' : '';

  let cache = null; // { servers, until }
  const CACHE_MS = 60 * 60 * 1000;

  function normalize(list) {
    const out = [];
    for (const s of (Array.isArray(list) ? list : [])) {
      if (!s || typeof s !== 'object') continue;
      let urls = s.urls || s.url || [];
      if (typeof urls === 'string') urls = [urls];
      urls = urls.filter(u => typeof u === 'string'
        && /^(stun|turn|turns):/.test(u)).slice(0, 12);
      if (!urls.length) continue;
      const entry = { urls };
      if (s.username) entry.username = String(s.username);
      if (s.credential) entry.credential = String(s.credential);
      out.push(entry);
    }
    return out;
  }

  async function fetchRemote() {
    if (provider === 'cloudflare') {
      const r = await fetch(cfBase + '/v1/turn/keys/'
        + encodeURIComponent(cfKeyId) + '/credentials/generate-ice-servers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json',
          Authorization: 'Bearer ' + cfToken },
        body: JSON.stringify({ ttl: 86400 })
      });
      if (!r.ok) throw new Error('Cloudflare TURN credentials failed: ' + r.status);
      const j = await r.json();
      // الرد ممكن يكون { iceServers: [...] } أو { iceServers: {...} }
      const list = Array.isArray(j.iceServers) ? j.iceServers : [j.iceServers];
      return normalize(list);
    }
    if (provider === 'metered') {
      const base = meteredBase
        || ('https://' + meteredApp + '.metered.live');
      const r = await fetch(base + '/api/v1/turn/credentials?apiKey='
        + encodeURIComponent(meteredKey));
      if (!r.ok) throw new Error('Metered TURN credentials failed: ' + r.status);
      const j = await r.json();
      return normalize(Array.isArray(j) ? j : j.iceServers);
    }
    return [];
  }

  // بيرجع { iceServers, turnConfigured, provider }
  async function iceServers() {
    if (!configured)
      return { iceServers: STUN_SERVERS, turnConfigured: false, provider: '' };
    if (provider === 'static') {
      return { iceServers: STUN_SERVERS.concat([
        { urls: staticUrls, username: staticUser, credential: staticCred }]),
        turnConfigured: true, provider };
    }
    if (cache && Date.now() < cache.until)
      return { iceServers: cache.servers, turnConfigured: true, provider };
    try {
      const remote = await fetchRemote();
      const hasTurn = remote.some(s => s.urls.some(u => u.startsWith('turn')));
      if (!hasTurn) throw new Error('TURN provider returned no TURN urls');
      const servers = STUN_SERVERS.concat(remote);
      cache = { servers, until: Date.now() + CACHE_MS };
      return { iceServers: servers, turnConfigured: true, provider };
    } catch (e) {
      console.error('TURN credentials error:', e && e.message);
      // فشل مؤقت: STUN بس بدل ما المكالمة تقع كلها، وبصراحة في الرد
      return { iceServers: STUN_SERVERS, turnConfigured: false, provider,
        turnError: true };
    }
  }

  return { configured, provider, iceServers };
}

module.exports = { createTurn, STUN_SERVERS };
