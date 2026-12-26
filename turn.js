// بلس شات — خوادم ICE (STUN/TURN) للمكالمات
// STUN العام دايمًا موجود كاحتياطي. TURN بيتهيأ من متغيرات بيئة السيرفر
// بس (مفيش أي سر في الكود أو التطبيق)، والمزود قابل للتبديل من غير
// تعديل كود:
//  - TURN_PROVIDER=expressturn|cloudflare|metered|static|none
//    لو اتضبط، المزود ده بس هو اللي يشتغل. لو ناقص/غلط، TURN يبقى
//    مقفول بصراحة بدل استخدام بيانات مزود تاني بالغلط.
//  - من غير TURN_PROVIDER، الأولوية: ExpressTURN ثم Cloudflare ثم
//    Metered ثم TURN ثابت عام.
// ExpressTURN (بيانات ثابتة من لوحة حساب محمد):
//    EXPRESSTURN_USERNAME + EXPRESSTURN_PASSWORD
//    EXPRESSTURN_URLS اختياري (مفصولة بفواصل)؛ الافتراضي UDP+TCP على
//    free.expressturn.com:3478 — بس لو المتغير مضبوط وكل عناوينه غلط
//    ده خطأ إعداد (turnConfigError) مش رجوع صامت للافتراضي.
//    EXPRESSTURN_CREDENTIAL اسم بديل للباسورد. كلمة السر ما تتقصش.
// Cloudflare: CLOUDFLARE_TURN_KEY_ID + CLOUDFLARE_TURN_KEY_API_TOKEN
// Metered: METERED_TURN_API_KEY + METERED_APP_NAME
// ثابت عام: TURN_URLS + TURN_USERNAME + TURN_CREDENTIAL
const STUN_SERVERS = [
  { urls: ['stun:stun.cloudflare.com:3478'] },
  { urls: ['stun:stun.l.google.com:19302'] }
];
const EXPRESSTURN_DEFAULT_URLS = [
  'turn:free.expressturn.com:3478?transport=udp',
  'turn:free.expressturn.com:3478?transport=tcp'
];
const PROVIDERS = ['expressturn', 'cloudflare', 'metered', 'static'];

function clean(value) { return String(value || '').trim(); }
// كلمة السر ما تتقصش مسافاتها: مسافة في الأول/الآخر جزء منها، وقصّها
// بيخلي الاعتماد غلط بصمت. البديل بيستخدم بس لو الأساسي فاضي تمامًا.
function secret(primary, fallback) {
  if (primary !== undefined && primary !== null && String(primary) !== '')
    return String(primary);
  return fallback === undefined || fallback === null ? '' : String(fallback);
}
function timeoutSignal(ms) {
  if (typeof AbortSignal !== 'undefined' && AbortSignal.timeout)
    return AbortSignal.timeout(ms);
  const ctl = new AbortController();
  setTimeout(() => ctl.abort(), ms).unref?.();
  return ctl.signal;
}
function parseUrls(value) {
  const seen = new Set();
  return String(value || '').split(/[,\n]/).map(s => s.trim())
    .filter(u => /^turns?:[^\s,]+$/i.test(u))
    .filter(u => !seen.has(u) && seen.add(u)).slice(0, 12);
}
function normalizeProvider(value) {
  const p = clean(value).toLowerCase().replace(/[\s_-]+/g, '');
  if (!p) return '';
  if (p === 'expressturn' || p === 'express') return 'expressturn';
  if (p === 'cloudflare' || p === 'cf') return 'cloudflare';
  if (p === 'metered') return 'metered';
  if (p === 'static' || p === 'generic' || p === 'custom') return 'static';
  if (p === 'none' || p === 'off' || p === 'disabled') return 'none';
  return 'invalid';
}

function createTurn(env) {
  env = env || process.env;
  const requested = normalizeProvider(env.TURN_PROVIDER);
  // EXPRESSTURN_URLS مضبوطة وكلها غلط = خطأ إعداد fail-closed، مش
  // رجوع صامت للعناوين الافتراضية (ممكن تكون مش بتاعة الحساب أصلًا).
  const expressUrlsRaw = clean(env.EXPRESSTURN_URLS);
  const expressUrls = parseUrls(env.EXPRESSTURN_URLS);
  const expressUrlsAllInvalid = !!expressUrlsRaw && expressUrls.length === 0;
  const configs = {
    expressturn: {
      urls: expressUrls.length ? expressUrls
        : (expressUrlsAllInvalid ? [] : EXPRESSTURN_DEFAULT_URLS.slice()),
      username: clean(env.EXPRESSTURN_USERNAME),
      credential: secret(env.EXPRESSTURN_PASSWORD, env.EXPRESSTURN_CREDENTIAL)
    },
    cloudflare: {
      keyId: clean(env.CLOUDFLARE_TURN_KEY_ID || env.TURN_KEY_ID),
      token: clean(env.CLOUDFLARE_TURN_KEY_API_TOKEN || env.TURN_KEY_API_TOKEN)
    },
    metered: {
      key: clean(env.METERED_TURN_API_KEY),
      app: clean(env.METERED_APP_NAME)
    },
    static: {
      urls: parseUrls(env.TURN_URLS),
      username: clean(env.TURN_USERNAME),
      credential: secret(env.TURN_CREDENTIAL, env.TURN_PASSWORD)
    }
  };
  const ready = {
    expressturn: !!(configs.expressturn.urls.length
      && configs.expressturn.username && configs.expressturn.credential),
    cloudflare: !!(configs.cloudflare.keyId && configs.cloudflare.token),
    metered: !!(configs.metered.key && configs.metered.app),
    static: !!(configs.static.urls.length && configs.static.username
      && configs.static.credential)
  };
  let provider = '';
  let configError = false;
  if (requested === 'none') provider = '';
  else if (requested === 'invalid') configError = true;
  else if (requested) {
    provider = requested;
    configError = !ready[provider];
  } else if (expressUrlsAllInvalid
      && (configs.expressturn.username || configs.expressturn.credential)) {
    // نية ExpressTURN واضحة (بيانات دخول موجودة) والعناوين كلها غلط:
    // خطأ إعداد صريح، من غير افتراضي ومن غير سقوط لمزود تاني بصمت.
    // (لو المزود مختار صراحة غيره فوق، متغيرات ExpressTURN بتتجاهل.)
    provider = 'expressturn';
    configError = true;
  } else {
    provider = PROVIDERS.find(p => ready[p]) || '';
  }
  const configured = !!(provider && ready[provider]);
  const cfBase = clean(env.CLOUDFLARE_TURN_API_BASE
    || 'https://rtc.live.cloudflare.com').replace(/\/$/, '');
  const meteredBase = clean(env.METERED_TURN_API_BASE).replace(/\/$/, '');
  let cache = null;
  let inflight = null; // طلب اعتماد واحد لكل الطلبات المتزامنة
  const CACHE_MS = 60 * 60 * 1000;
  const fetchTimeoutMs = parseInt(env.TURN_FETCH_TIMEOUT_MS, 10) > 0
    ? parseInt(env.TURN_FETCH_TIMEOUT_MS, 10) : 5000;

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
        + encodeURIComponent(configs.cloudflare.keyId)
        + '/credentials/generate-ice-servers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json',
          Authorization: 'Bearer ' + configs.cloudflare.token },
        body: JSON.stringify({ ttl: 86400 }),
        signal: timeoutSignal(fetchTimeoutMs)
      });
      if (!r.ok) throw new Error('Cloudflare TURN credentials failed: ' + r.status);
      const j = await r.json();
      return normalize(Array.isArray(j.iceServers) ? j.iceServers : [j.iceServers]);
    }
    if (provider === 'metered') {
      const base = meteredBase
        || ('https://' + configs.metered.app + '.metered.live');
      const r = await fetch(base + '/api/v1/turn/credentials?apiKey='
        + encodeURIComponent(configs.metered.key),
        { signal: timeoutSignal(fetchTimeoutMs) });
      if (!r.ok) throw new Error('Metered TURN credentials failed: ' + r.status);
      const j = await r.json();
      return normalize(Array.isArray(j) ? j : j.iceServers);
    }
    return [];
  }

  async function iceServers() {
    if (!configured) {
      const out = { iceServers: STUN_SERVERS, turnConfigured: false,
        provider: requested === 'none' ? '' : provider };
      if (configError) out.turnConfigError = true;
      return out;
    }
    if (provider === 'expressturn' || provider === 'static') {
      const c = configs[provider];
      return { iceServers: STUN_SERVERS.concat([
        { urls: c.urls, username: c.username, credential: c.credential }]),
        turnConfigured: true, provider };
    }
    if (cache && Date.now() < cache.until)
      return { iceServers: cache.servers, turnConfigured: true, provider };
    // تجميع المتزامن: الكل يستنى نفس الطلب بدل ما كل مكالمة تضرب
    // المزود لوحدها (وحصته) في نفس اللحظة.
    if (inflight) return inflight;
    inflight = (async () => {
      try {
        const remote = await fetchRemote();
        if (!remote.some(s => s.urls.some(u => u.startsWith('turn'))))
          throw new Error('TURN provider returned no TURN urls');
        const servers = STUN_SERVERS.concat(remote);
        cache = { servers, until: Date.now() + CACHE_MS };
        return { iceServers: servers, turnConfigured: true, provider };
      } catch (e) {
        console.error('TURN credentials error:', e && e.message);
        return { iceServers: STUN_SERVERS, turnConfigured: false, provider,
          turnError: true };
      } finally {
        inflight = null;
      }
    })();
    return inflight;
  }

  return { configured, provider: configured || configError ? provider : '',
    configError, iceServers };
}

module.exports = { createTurn, STUN_SERVERS, EXPRESSTURN_DEFAULT_URLS };
