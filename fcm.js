// بلس شات — إرسال إشعارات FCM عبر HTTP v1 (من غير مكتبات خارجية)
// حساب الخدمة بييجي من متغير البيئة FIREBASE_SERVICE_ACCOUNT_JSON بس
// (JSON كامل أو base64 له) — مفيش أي مفتاح في الكود. لو المتغير مش
// موجود أو تالف، الإشعارات بتتعطل بهدوء والسيرفر بيشتغل عادي.
const crypto = require('crypto');

function parseServiceAccount(raw) {
  if (!raw || !String(raw).trim()) return null;
  let text = String(raw).trim();
  try {
    const sa = JSON.parse(text);
    if (sa && sa.client_email && sa.private_key && sa.project_id) return sa;
    return null;
  } catch (e) {
    try {
      const sa = JSON.parse(Buffer.from(text, 'base64').toString('utf8'));
      if (sa && sa.client_email && sa.private_key && sa.project_id) return sa;
    } catch (e2) { /* مش base64 صالح */ }
    return null;
  }
}

function timeoutSignal(ms) {
  if (typeof AbortSignal !== 'undefined' && AbortSignal.timeout)
    return AbortSignal.timeout(ms);
  const ctl = new AbortController();
  setTimeout(() => ctl.abort(), ms).unref?.();
  return ctl.signal;
}

function b64url(buf) {
  return Buffer.from(buf).toString('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function createFcm(env) {
  env = env || process.env;
  const sa = parseServiceAccount(env.FIREBASE_SERVICE_ACCOUNT_JSON || '');
  // عناوين بديلة للاختبارات بس (محاكاة FCM محليًا)؛ في الإنتاج مش بتتضبط
  const apiBase = (env.FCM_API_BASE || 'https://fcm.googleapis.com').replace(/\/$/, '');
  const tokenUrl = env.FCM_TOKEN_URL || 'https://oauth2.googleapis.com/token';
  let cachedToken = '';
  let cachedUntil = 0;
  let tokenInflight = null;
  // مهلة لكل طلب شبكة: FCM المعلّق ما يعلّقش الإرسال للأبد
  const fetchTimeoutMs = parseInt(env.FCM_FETCH_TIMEOUT_MS, 10) > 0
    ? parseInt(env.FCM_FETCH_TIMEOUT_MS, 10) : 10000;

  async function accessToken() {
    if (cachedToken && Date.now() < cachedUntil - 60000) return cachedToken;
    if (tokenInflight) return tokenInflight;
    tokenInflight = fetchAccessToken().finally(() => { tokenInflight = null; });
    return tokenInflight;
  }

  async function fetchAccessToken() {
    const now = Math.floor(Date.now() / 1000);
    const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const claims = b64url(JSON.stringify({
      iss: sa.client_email,
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: tokenUrl,
      iat: now, exp: now + 3600
    }));
    const unsigned = header + '.' + claims;
    const signer = crypto.createSign('RSA-SHA256');
    signer.update(unsigned);
    const signature = b64url(signer.sign(sa.private_key));
    const assertion = unsigned + '.' + signature;
    const r = await fetch(tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'grant_type=' + encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer')
        + '&assertion=' + encodeURIComponent(assertion),
      signal: timeoutSignal(fetchTimeoutMs)
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.access_token)
      throw new Error('FCM auth failed: ' + r.status);
    cachedToken = j.access_token;
    cachedUntil = Date.now() + (Number(j.expires_in) || 3600) * 1000;
    return cachedToken;
  }

  // بيرجع { ok, dead } — dead يعني التوكن ميت ولازم يتشال من عندنا
  async function send(token, data, opts) {
    opts = opts || {};
    if (!sa) return { ok: false, dead: false, disabled: true };
    try {
      const at = await accessToken();
      const r = await fetch(
        apiBase + '/v1/projects/' + encodeURIComponent(sa.project_id) + '/messages:send',
        { method: 'POST',
          headers: { 'Content-Type': 'application/json',
            Authorization: 'Bearer ' + at },
          body: JSON.stringify({ message: {
            token,
            data,
            android: { priority: 'HIGH',
              // collapse_key: إعادة إرسال نفس المكالمة تستبدل
              // الإشعار اللي لسه ما وصلش بدل ما تكدّس نسخ منه
              ...(opts.collapseKey
                ? { collapse_key: String(opts.collapseKey).slice(0, 64) }
                : {}),
              ttl: (opts.ttlSec ? Math.max(0, Math.floor(opts.ttlSec)) : 86400) + 's' }
          } }),
          signal: timeoutSignal(fetchTimeoutMs) });
      if (r.ok) return { ok: true, dead: false };
      const j = await r.json().catch(() => ({}));
      const details = (j.error && j.error.details) || [];
      const code = (details.find(d => d && d.errorCode) || {}).errorCode
        || (j.error && j.error.status) || '';
      const dead = code === 'UNREGISTERED' || code === 'SENDER_ID_MISMATCH'
        || r.status === 404;
      if (!dead) console.error('FCM send failed:', r.status, code);
      return { ok: false, dead, status: r.status, code };
    } catch (e) {
      console.error('FCM send error:', e && e.message);
      return { ok: false, dead: false };
    }
  }

  return { enabled: !!sa, projectId: sa ? sa.project_id : '', send };
}

module.exports = { createFcm, parseServiceAccount };
