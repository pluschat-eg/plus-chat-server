// بلس شات — إرسال إيميل استرجاع كلمة السر (من غير مكتبات خارجية).
//
// المزود بيختار من متغيرات البيئة بس، والمفاتيح ما بتطلعش بره السيرفر
// ولا بتتكتب في أي لوج:
//   BREVO_API_KEY  + MAIL_FROM  -> Brevo transactional API
//                                  (باقة مجانية ٣٠٠ إيميل/يوم، من غير كارت؛
//                                  لازم تفعيل مرسل موثق في حساب Brevo)
//   RESEND_API_KEY + MAIL_FROM  -> Resend API
//                                  (مجاني، بس الإرسال لأي حد غير صاحب
//                                  الحساب محتاج دومين موثق)
//   MAILJET_API_KEY + MAILJET_SECRET_KEY + MAIL_FROM -> Mailjet Send API
//                                  (مجاني ٢٠٠/يوم و٦٠٠٠/شهر من غير كارت؛
//                                  لازم توثيق مرسل/دومين، ولوجو Mailjet
//                                  بيظهر في إيميلات الخطة المجانية)
// MAIL_FROM صيغته "بلس شات <no-reply@example.com>" أو إيميل بس، ولازم
// يكون مرسل موثق عند المزود وإلا الإرسال هيترفض من عنده.
//
// PLUSCHAT_MAIL_CAPTURE_FILE: للاختبارات المحلية بس — كل إيميل بيتكتب
// سطر JSON في الملف بدل ما يتبعت. ما يتحطش في الإنتاج أبدًا لأنه
// بيحتوي كود الاسترجاع نفسه.
const fs = require('fs');

function parseFrom(raw) {
  const s = String(raw || '').trim();
  const m = s.match(/^(.*?)<([^<>\s]+@[^<>\s]+)>$/);
  if (m) return { name: m[1].trim().replace(/^"|"$/g, '') || 'بلس شات',
    email: m[2].trim().toLowerCase() };
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s))
    return { name: 'بلس شات', email: s.toLowerCase() };
  return null;
}

function createMailer(env, fetchImpl) {
  env = env || process.env;
  const doFetch = fetchImpl || fetch;
  const from = parseFrom(env.MAIL_FROM);
  const captureFile = String(env.PLUSCHAT_MAIL_CAPTURE_FILE || '').trim();
  let provider = '';
  let apiKey = '';
  if (captureFile) provider = 'capture';
  else if (env.BREVO_API_KEY && from) { provider = 'brevo'; apiKey = env.BREVO_API_KEY; }
  else if (env.MAILJET_API_KEY && env.MAILJET_SECRET_KEY && from) {
    provider = 'mailjet';
    apiKey = Buffer.from(env.MAILJET_API_KEY + ':' + env.MAILJET_SECRET_KEY)
      .toString('base64');
  }
  else if (env.RESEND_API_KEY && from) { provider = 'resend'; apiKey = env.RESEND_API_KEY; }

  async function postJson(url, headers, payload) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10000);
    try {
      const r = await doFetch(url, { method: 'POST',
        headers: Object.assign({ 'Content-Type': 'application/json' }, headers),
        body: JSON.stringify(payload), signal: ctrl.signal });
      // جسم الرد ما بيتلوجش أبدًا (ممكن يحتوي تفاصيل حساب المزود)
      if (!r || r.status < 200 || r.status >= 300)
        throw new Error('mail provider status ' + (r && r.status));
      return true;
    } finally { clearTimeout(timer); }
  }

  return {
    enabled: !!provider,
    provider,
    async send(to, subject, text) {
      if (!provider) throw new Error('mail not configured');
      if (provider === 'capture') {
        fs.appendFileSync(captureFile,
          JSON.stringify({ to, subject, text }) + '\n');
        return true;
      }
      if (provider === 'brevo') {
        return postJson('https://api.brevo.com/v3/smtp/email',
          { 'api-key': apiKey, accept: 'application/json' },
          { sender: { name: from.name, email: from.email },
            to: [{ email: to }], subject, textContent: text });
      }
      if (provider === 'mailjet') {
        return postJson('https://api.mailjet.com/v3.1/send',
          { Authorization: 'Basic ' + apiKey },
          { Messages: [{ From: { Email: from.email, Name: from.name },
              To: [{ Email: to }], Subject: subject, TextPart: text }] });
      }
      return postJson('https://api.resend.com/emails',
        { Authorization: 'Bearer ' + apiKey },
        { from: from.name + ' <' + from.email + '>',
          to: [to], subject, text });
    },
  };
}

module.exports = { createMailer, parseFrom };
