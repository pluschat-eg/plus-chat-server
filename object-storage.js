// بلس شات — أساس تخزين الوسائط السحابي (S3-compatible، زي Backblaze B2).
//
// ⚠️ دي وحدة جاهزة للربط بس، مش مربوطة بتدفق الرسائل ومش معناها إن
// التخزين السحابي شغال. الربط يحصل بعد ما محمد يعمل حساب B2 بنفسه
// ويدخل المفاتيح بنفسه في Railway (مش في الشات ومش في الكود):
//   MEDIA_S3_ENDPOINT           مثال: https://s3.us-west-004.backblazeb2.com
//   MEDIA_S3_REGION             مثال: us-west-004
//   MEDIA_S3_BUCKET             اسم الباكت الخاص (private)
//   MEDIA_S3_ACCESS_KEY_ID      مفتاح التطبيق من B2
//   MEDIA_S3_SECRET_ACCESS_KEY  السر المقابل — ما بيطلعش بره السيرفر أبدًا
//
// من غير مكتبات خارجية: روابط presigned قصيرة العمر بتوقيع AWS SigV4
// باستخدام crypto بس. العميل يرفع/ينزّل مباشرة من التخزين بالرابط
// المؤقت، والسيرفر ما بيمرّرش ملفات الوسائط من خلاله.
//
// قواعد أمان ثابتة:
//   - fail closed: أي متغير ناقص أو غلط => configured=false، وأي محاولة
//     توقيع ترمي خطأ. مافيش قيم افتراضية ومافيش نجاح وهمي.
//   - الأسرار ما بتتسجلش في لوج وما بترجعش في أي نتيجة أو رسالة خطأ.
//     (الـ access key id بيظهر في باراميتر X-Amz-Credential جوه الرابط
//     الموقّع، وده طبيعي في SigV4 ومش سر؛ السر نفسه عمره ما بيظهر.)
//   - object key لازم يبدأ بـ prefix آمن معروف، وممنوع «..» أو مسارات
//     مطلقة أو رموز مشفرة أو فراغات — التحقق قبل التوقيع دايمًا.
//   - الرفع (PUT) بيوقّع نوع المحتوى والحجم بالضبط، فالعميل ما يقدرش
//     يرفع نوع أو حجم غير اللي السيرفر وافق عليه بالرابط ده.
//   - عمر الرابط قصير: من ثانية واحدة لحد ٩٠٠ ثانية (١٥ دقيقة) كحد أقصى.
const crypto = require('crypto');

const ENV_NAMES = [
  'MEDIA_S3_ENDPOINT',
  'MEDIA_S3_REGION',
  'MEDIA_S3_BUCKET',
  'MEDIA_S3_ACCESS_KEY_ID',
  'MEDIA_S3_SECRET_ACCESS_KEY',
];

// prefixes مسموحة بس — أي مفتاح براها مرفوض قبل التوقيع.
const KEY_PREFIXES = { media: 'media/', avatar: 'avatars/', status: 'status/' };
const ALLOWED_PREFIXES = Object.values(KEY_PREFIXES);

// أنواع محتوى الوسائط المسموحة وحد الحجم لكل نوع (بالبايت).
// أي نوع بره القايمة دي (html، octet-stream، تنفيذي...) مرفوض.
const MB = 1024 * 1024;
const CONTENT_TYPES = {
  'image/jpeg': { ext: 'jpg', maxBytes: 10 * MB },
  'image/png': { ext: 'png', maxBytes: 10 * MB },
  'image/webp': { ext: 'webp', maxBytes: 10 * MB },
  'image/gif': { ext: 'gif', maxBytes: 10 * MB },
  'video/mp4': { ext: 'mp4', maxBytes: 64 * MB },
  'video/webm': { ext: 'webm', maxBytes: 64 * MB },
  'audio/mpeg': { ext: 'mp3', maxBytes: 16 * MB },
  'audio/ogg': { ext: 'ogg', maxBytes: 16 * MB },
  'audio/mp4': { ext: 'm4a', maxBytes: 16 * MB },
  'audio/wav': { ext: 'wav', maxBytes: 16 * MB },
  'application/pdf': { ext: 'pdf', maxBytes: 32 * MB },
};

const DEFAULT_EXPIRES_SECONDS = 300;
const MAX_EXPIRES_SECONDS = 900;
const MAX_KEY_LENGTH = 512;

function storageError(code, message) {
  const e = new Error(message);
  e.code = code;
  return e;
}

// ترميز URI على طريقة AWS: كل حاجة تتكود ما عدا A-Za-z0-9 و - _ . ~
function awsUriEncode(value) {
  return encodeURIComponent(String(value)).replace(/[!'()*]/g, (c) =>
    '%' + c.charCodeAt(0).toString(16).toUpperCase());
}

function sha256Hex(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function hmac(key, text) {
  return crypto.createHmac('sha256', key).update(text, 'utf8').digest();
}

// تحقق صارم من object key. بيرجع المفتاح زي ما هو لو سليم، ويرمي خطأ
// لو فيه أي حاجة خطرة. ما بيطبعش المفتاح المرفوض في رسالة الخطأ.
function validateObjectKey(key) {
  const bad = () => {
    throw storageError('MEDIA_KEY_INVALID', 'invalid object key');
  };
  if (typeof key !== 'string' || !key || key.length > MAX_KEY_LENGTH) bad();
  if (key !== key.trim()) bad();
  // ممنوع: مسار مطلق، باك سلاش، ترميز % (ممكن يخبي .. أو /)، تحكم/فراغات
  if (key.startsWith('/') || key.includes('\\') || key.includes('%')) bad();
  if (/[\s\u0000-\u001f\u007f]/.test(key)) bad();
  if (!ALLOWED_PREFIXES.some((p) => key.startsWith(p))) bad();
  const segments = key.split('/');
  if (segments.length < 2) bad();
  for (const seg of segments) {
    // كل جزء: يبدأ بحرف/رقم، وحروف آمنة بس، وممنوع «..» في أي مكان
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(seg)) bad();
    if (seg.includes('..')) bad();
  }
  // لازم اسم ملف فعلي بعد الـ prefix، مش الـ prefix لوحده
  if (segments[segments.length - 1].length < 1) bad();
  return key;
}

function validateContentType(contentType) {
  const ct = String(contentType || '').trim().toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(CONTENT_TYPES, ct)) {
    throw storageError('MEDIA_CONTENT_TYPE_INVALID', 'unsupported content type');
  }
  return ct;
}

function validateExpires(expiresSeconds) {
  const v = expiresSeconds === undefined
    ? DEFAULT_EXPIRES_SECONDS : expiresSeconds;
  if (!Number.isInteger(v) || v < 1 || v > MAX_EXPIRES_SECONDS) {
    throw storageError('MEDIA_EXPIRES_INVALID',
      'expiresSeconds must be an integer between 1 and ' + MAX_EXPIRES_SECONDS);
  }
  return v;
}

// يبني مفتاح آمن من أجزاء موثقة بدل ما العميل يختار المسار بنفسه:
// media/<ownerId>/<uuid>.<ext> — الـ uuid عشوائي فمافيش تخمين ولا تصادم.
function buildObjectKey(opts) {
  opts = opts || {};
  const prefix = KEY_PREFIXES[opts.kind];
  if (!prefix) {
    throw storageError('MEDIA_KEY_INVALID', 'unknown media kind');
  }
  const ownerId = String(opts.ownerId || '');
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(ownerId)) {
    throw storageError('MEDIA_KEY_INVALID', 'invalid owner id');
  }
  const ct = validateContentType(opts.contentType);
  const key = prefix + ownerId + '/' + crypto.randomUUID()
    + '.' + CONTENT_TYPES[ct].ext;
  return validateObjectKey(key);
}

function parseConfig(env) {
  const missing = [];
  const values = {};
  for (const name of ENV_NAMES) {
    const v = String((env && env[name]) || '').trim();
    if (!v) missing.push(name);
    values[name] = v;
  }
  if (missing.length) return { configured: false, missing };

  const invalid = (name) => ({ configured: false, missing: [], invalid: name });

  // endpoint: https بس، من غير بيانات دخول في الرابط، ومن غير query/hash
  // أو مسار — الشكل المتوقع أصل نقي زي https://s3.<region>.backblazeb2.com
  let endpoint;
  try { endpoint = new URL(values.MEDIA_S3_ENDPOINT); } catch (e) {
    return invalid('MEDIA_S3_ENDPOINT');
  }
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password
      || endpoint.search || endpoint.hash
      || (endpoint.pathname !== '/' && endpoint.pathname !== '')) {
    return invalid('MEDIA_S3_ENDPOINT');
  }
  if (!/^[a-z0-9][a-z0-9-]{1,31}$/.test(values.MEDIA_S3_REGION)) {
    return invalid('MEDIA_S3_REGION');
  }
  const bucket = values.MEDIA_S3_BUCKET;
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)
      || bucket.includes('..') || /^\d+\.\d+\.\d+\.\d+$/.test(bucket)) {
    return invalid('MEDIA_S3_BUCKET');
  }
  // المفاتيح: من غير فراغات أو رموز تحكم (قيمتها ما بتتطبعش أبدًا)
  for (const name of ['MEDIA_S3_ACCESS_KEY_ID', 'MEDIA_S3_SECRET_ACCESS_KEY']) {
    if (/[\s\u0000-\u001f\u007f]/.test(values[name])) return invalid(name);
  }

  return {
    configured: true,
    missing: [],
    endpointOrigin: endpoint.origin,
    host: endpoint.host,
    region: values.MEDIA_S3_REGION,
    bucket,
    accessKeyId: values.MEDIA_S3_ACCESS_KEY_ID,
    secretAccessKey: values.MEDIA_S3_SECRET_ACCESS_KEY,
  };
}

// opts.now: دالة ترجع Date — للاختبارات بس (تثبيت الوقت)، الافتراضي دلوقتي.
function createObjectStorage(env, opts) {
  env = env || process.env;
  const now = (opts && typeof opts.now === 'function')
    ? opts.now : () => new Date();
  const doFetch = (opts && opts.fetchImpl) || fetch;
  const cfg = parseConfig(env);

  function assertConfigured() {
    if (!cfg.configured) {
      throw storageError('MEDIA_STORAGE_NOT_CONFIGURED',
        'media object storage is not configured');
    }
  }

  // توقيع SigV4 لرابط presigned (path-style: /<bucket>/<key>).
  // signedHeaders: كائن هيدرز إضافية موقعة (للرفع: النوع والحجم).
  function presign(method, key, expiresSeconds, signedHeaders) {
    assertConfigured();
    validateObjectKey(key);
    const expires = validateExpires(expiresSeconds);

    const date = now();
    const amzDate = date.toISOString().replace(/[:-]|\.\d{3}/g, '');
    const dateStamp = amzDate.slice(0, 8);
    const scope = dateStamp + '/' + cfg.region + '/s3/aws4_request';

    const headers = Object.assign({ host: cfg.host }, signedHeaders || {});
    const signedHeaderNames = Object.keys(headers).sort();
    const canonicalHeaders = signedHeaderNames
      .map((n) => n + ':' + String(headers[n]).trim() + '\n').join('');
    const signedHeadersValue = signedHeaderNames.join(';');

    const query = {
      'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
      'X-Amz-Credential': cfg.accessKeyId + '/' + scope,
      'X-Amz-Date': amzDate,
      'X-Amz-Expires': String(expires),
      'X-Amz-SignedHeaders': signedHeadersValue,
    };
    const canonicalQuery = Object.keys(query).sort()
      .map((n) => awsUriEncode(n) + '=' + awsUriEncode(query[n])).join('&');

    const canonicalUri = '/' + awsUriEncode(cfg.bucket) + '/'
      + key.split('/').map(awsUriEncode).join('/');

    const canonicalRequest = [
      method,
      canonicalUri,
      canonicalQuery,
      canonicalHeaders,
      signedHeadersValue,
      'UNSIGNED-PAYLOAD',
    ].join('\n');

    const stringToSign = [
      'AWS4-HMAC-SHA256',
      amzDate,
      scope,
      sha256Hex(canonicalRequest),
    ].join('\n');

    const kDate = hmac('AWS4' + cfg.secretAccessKey, dateStamp);
    const kRegion = hmac(kDate, cfg.region);
    const kService = hmac(kRegion, 's3');
    const kSigning = hmac(kService, 'aws4_request');
    const signature = crypto.createHmac('sha256', kSigning)
      .update(stringToSign, 'utf8').digest('hex');

    return {
      url: cfg.endpointOrigin + canonicalUri + '?' + canonicalQuery
        + '&X-Amz-Signature=' + signature,
      method,
      key,
      expiresSeconds: expires,
      expiresAt: new Date(date.getTime() + expires * 1000).toISOString(),
    };
  }

  return {
    // true بس لو الخمس متغيرات موجودة وسليمة الشكل. دي مش شهادة إن
    // الحساب/الباكت شغالين فعليًا — التأكد الحقيقي بيحصل أول رفع/تنزيل
    // بعد الربط، ولسه ما اتربطش.
    configured: cfg.configured,

    // حالة آمنة للعرض/الـ health: أسماء المتغيرات الناقصة بس، من غير
    // أي قيمة سرية ولا حتى الـ access key id.
    status() {
      if (!cfg.configured) {
        const s = { configured: false, provider: 's3-compatible',
          missing: cfg.missing.slice() };
        if (cfg.invalid) s.invalid = cfg.invalid;
        return s;
      }
      return { configured: true, provider: 's3-compatible',
        bucket: cfg.bucket, region: cfg.region, endpoint: cfg.endpointOrigin };
    },

    buildObjectKey,

    // رابط رفع مؤقت: النوع والحجم موقعين، فالعميل لازم يبعت نفس
    // Content-Type وContent-Length بالضبط وإلا التخزين يرفض التوقيع.
    presignPut(args) {
      args = args || {};
      const key = validateObjectKey(args.key);
      const contentType = validateContentType(args.contentType);
      const size = args.contentLength;
      const max = CONTENT_TYPES[contentType].maxBytes;
      if (!Number.isInteger(size) || size < 1 || size > max) {
        throw storageError('MEDIA_SIZE_INVALID',
          'contentLength must be an integer between 1 and ' + max
          + ' for ' + contentType);
      }
      const r = presign('PUT', key, args.expiresSeconds, {
        'content-length': String(size),
        'content-type': contentType,
      });
      r.contentType = contentType;
      r.contentLength = size;
      r.requiredHeaders = {
        'Content-Type': contentType,
        'Content-Length': String(size),
      };
      return r;
    },

    // رابط تنزيل مؤقت لمفتاح موجود أصلًا (المفتاح بيتحقق منه برضه).
    presignGet(args) {
      args = args || {};
      return presign('GET', validateObjectKey(args.key), args.expiresSeconds);
    },

    // رابط حذف مؤقت (العميل أو السيرفر ينفذه مرة واحدة).
    presignDelete(args) {
      args = args || {};
      return presign('DELETE', validateObjectKey(args.key),
        args.expiresSeconds);
    },

    // حذف من السيرفر نفسه برابط موقّع قصير (حذف حالة منتهية مثلًا).
    // 404 من التخزين = الملف مش موجود أصلًا، وده نجاح للحذف.
    async deleteObject(key) {
      const r = presign('DELETE', validateObjectKey(key), 120);
      const resp = await doFetch(r.url, { method: 'DELETE' });
      if (!resp || (resp.status !== 204 && resp.status !== 200
          && resp.status !== 404))
        throw storageError('MEDIA_DELETE_FAILED',
          'object delete failed: ' + (resp && resp.status));
      return true;
    },
  };
}

module.exports = {
  createObjectStorage,
  validateObjectKey,
  buildObjectKey,
  CONTENT_TYPES,
  ALLOWED_PREFIXES,
  DEFAULT_EXPIRES_SECONDS,
  MAX_EXPIRES_SECONDS,
};
