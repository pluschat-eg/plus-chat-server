// بلس شات — دليل مفاتيح أجهزة وحزم مفاتيح (public key directory +
// Signal-style prekey bundles) فقط.
//
// ⚠️ دي مرحلة أساس بس، ومش تشفير طرفي شغال: الملف ده بيخزن وبيتحقق من
// المفاتيح العامة للأجهزة وحزمها (هوية اتفاق + هوية توقيع + signed
// prekey موقّع + one-time prekeys)، لكنه ما بيشفرش أي رسالة وما
// بيخترعش بروتوكول رسائل. تشفير الرسائل فعليًا يحتاج بروتوكول مراجع
// ومعروف (Signal-style: X3DH لبدء الجلسة + Double Ratchet للرسائل +
// sender keys للجروبات + إدارة multi-device + نسخ احتياطي مشفر) وتنفيذه
// ومراجعته لوحده قبل ما يتقال إن فيه E2E. لحد ما ده يحصل، الرسائل مش
// مشفرة طرفيًا، ومفيش حاجة هنا مربوطة بتدفق الرسائل.
//
// قواعد صارمة هنا:
// - مفاتيح عامة بس؛ أي حقل مفتاح خاص (في أي مستوى متداخل) مرفوض،
//   والمفاتيح الخاصة ما توصلش للسيرفر أصلًا ولا تتخزن ولا تتسجل.
// - الـsigned prekey ما بيتقبلش إلا بتوقيع صحيح من مفتاح توقيع الجهاز
//   على payload مربوط بالمستخدم والجهاز وهوية الاتفاق (تحت)، والسيرفر
//   بيتحقق من التوقيع فعليًا وقت التسجيل والاستبدال والاسترجاع.
// - الـone-time prekey بيطلع مرة واحدة بس: claim بيحذفه من المخزن في
//   نفس العملية المتزامنة قبل ما يرجع الحزمة. دي ذرّية داخل العملية
//   دي بس؛ اللي بيحفظ snapshot لازم يحفظ الحذف بشكل دائم وذرّي قبل ما
//   يسلّم الحزمة للطالب، وإلا إعادة تشغيل من snapshot قديمة ممكن
//   تطلّع نفس الـOTP تاني.
// - الموديول نقي: مفيش I/O ولا شبكة ولا قاعدة بيانات، وقابل للاختبار
//   لوحده. الحفظ الدائم مسؤولية المستدعي (snapshot/restore تحت).
// - دوال الإدارة (تسجيل/تجديد/إضافة/حذف/حالة) بتفترض إن المستدعي
//   اتحقق إن الطالب هو صاحب الحساب نفسه، زي registerDevice الأصلية.
// - قراءة/claim مفاتيح مستخدم تاني قرارها من المستدعي (canAccess)،
//   والافتراضي الرفض (fail closed) بنفس الرد سواء المستخدم/الجهاز
//   موجود ولا لأ، عشان ما يتسربش وجود ولا مفاتيح لغير المسموح.
const crypto = require('crypto');

// خوارزميات الجهاز القديمة (legacy device record) زي ما هي للتوافق.
const ALGORITHMS = Object.freeze(['X25519', 'P-256']);
// هوية التوقيع في الحزمة: Ed25519 أو P-256 (ECDSA).
const SIGNING_ALGORITHMS = Object.freeze(['Ed25519', 'P-256']);
const DEFAULT_MAX_DEVICES = 10;
const MAX_DEVICES_CAP = 100;
const DEFAULT_MAX_ONE_TIME_PREKEYS = 200;
const DEFAULT_MAX_ONE_TIME_PREKEY_BATCH = 100;
const MAX_ONE_TIME_PREKEYS_CAP = 1000;
// سقف لعدد المستخدمين في snapshot واحدة عشان الاسترجاع ما يبقاش
// مدخل استنزاف ذاكرة؛ حدود الأجهزة/الـOTP لكل مستخدم تحت.
const MAX_SNAPSHOT_USERS = 100000;
// registrationId على طريقة Signal: 14 بت، من 1 لحد 16383.
const REGISTRATION_ID_MIN = 1;
const REGISTRATION_ID_MAX = 16383;
// معرّفات الـprekeys: أعداد صحيحة موجبة في نطاق 31 بت.
const KEY_ID_MIN = 1;
const KEY_ID_MAX = 2147483647;
// بصمة الجهاز: SHA-256 بفصل نطاق (domain separation) عشان نفس البايتات
// بخوارزمية مختلفة ما تطلعش نفس البصمة. دي بصمة مفتاح جهاز واحد، مش
// "رقم أمان" (safety number) بين طرفين؛ ده بييجي مع البروتوكول نفسه.
const FINGERPRINT_DOMAIN = 'plus-chat-e2ee-device-v1';
// نطاق توقيع الـsigned prekey؛ تغيير شكل الـpayload يستلزم نسخة جديدة.
const SIGNED_PREKEY_DOMAIN = 'plus-chat-e2ee-signed-prekey-v1';

const USER_ID_RE = /^[A-Za-z0-9._@+\-]{1,128}$/;
const DEVICE_ID_RE = /^[A-Za-z0-9._\-]{1,64}$/;
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
// الحقول المسموحة بس في كل مستوى؛ أي حقل زيادة مرفوض، وحقول المفاتيح
// الخاصة ليها كود خطأ لوحدها عشان المستدعي يميزها ويتعامل معاها بجدية.
const DEVICE_FIELDS = new Set(['deviceId', 'algorithm', 'publicKey', 'registrationId']);
const BUNDLE_FIELDS = new Set([
  'deviceId', 'registrationId', 'identityKey', 'signingKey',
  'signedPreKey', 'oneTimePreKeys'
]);
const KEY_FIELDS = new Set(['algorithm', 'publicKey']);
const SIGNED_PREKEY_FIELDS = new Set(['keyId', 'publicKey', 'signature']);
const ONE_TIME_PREKEY_FIELDS = new Set(['keyId', 'publicKey']);
const SNAPSHOT_BUNDLE_FIELDS = new Set(['signingKey', 'signedPreKey', 'oneTimePreKeys']);
const PRIVATE_KEY_FIELDS = new Set([
  'private', 'secret', 'secretkey', 'seed', 'd', 'priv', 'scalar',
  'keypair', 'signingsecret', 'identitysecret'
]);

// ثوابت منحنى P-256 للتحقق إن النقطة على المنحنى فعلًا.
const P256_P = (1n << 256n) - (1n << 224n) + (1n << 192n) + (1n << 96n) - 1n;
const P256_B = BigInt('0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604b');

function fail(error) { return { ok: false, error }; }

function isValidUserId(userId) {
  return typeof userId === 'string' && USER_ID_RE.test(userId);
}
function isValidDeviceId(deviceId) {
  return typeof deviceId === 'string' && DEVICE_ID_RE.test(deviceId);
}
function isValidKeyId(keyId) {
  return Number.isInteger(keyId) && keyId >= KEY_ID_MIN && keyId <= KEY_ID_MAX;
}
function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
function isPrivateFieldName(key) {
  const normalized = key.toLowerCase().replace(/[_-]/g, '');
  return normalized.includes('private') || PRIVATE_KEY_FIELDS.has(normalized);
}
// فحص حقول مستوى واحد: مفتاح خاص أولًا، وبعده أي حقل غير مسموح.
function checkFields(input, allowed) {
  for (const key of Object.keys(input)) {
    if (isPrivateFieldName(key)) return fail('private_key_forbidden');
    if (!allowed.has(key)) return fail('unknown_field');
  }
  return { ok: true };
}

// فك base64 صارم: الشكل القانوني بس (من غير مسافات ولا base64url ولا
// PEM)، وإعادة الترميز لازم تطابق المدخل حرفيًا.
function decodeBase64Strict(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length % 4 !== 0)
    return null;
  if (!BASE64_RE.test(value)) return null;
  const buf = Buffer.from(value, 'base64');
  if (buf.toString('base64') !== value) return null;
  return buf;
}

function isOnP256Curve(buf) {
  // الشكل المقبول الوحيد: نقطة غير مضغوطة SEC1 ‏0x04‖X(32)‖Y(32)‏،
  // عشان كل مفتاح يبقى له ترميز واحد وبصمة واحدة.
  if (buf.length !== 65 || buf[0] !== 0x04) return false;
  const x = BigInt('0x' + buf.subarray(1, 33).toString('hex'));
  const y = BigInt('0x' + buf.subarray(33, 65).toString('hex'));
  if (x >= P256_P || y >= P256_P) return false;
  const lhs = (y * y) % P256_P;
  const rhs = (x * x * x - 3n * x + P256_B) % P256_P;
  return lhs === (rhs + P256_P) % P256_P;
}

// التحقق من شكل المفتاح العام حسب الخوارزمية:
// - X25519 وEd25519: ‏32 بايت خام، مش كلها أصفار.
// - P-256: نقطة SEC1 غير مضغوطة على المنحنى (65 بايت).
// ده تحقق شكل بس؛ رفض نقاط X25519 الصغيرة الرتبة/المخرج الصفري وقت
// الاتفاق على المفتاح مسؤولية بروتوكول التشفير نفسه لما يتنفذ.
function validatePublicKey(algorithm, publicKey) {
  const buf = decodeBase64Strict(publicKey);
  if (!buf) return fail('invalid_public_key');
  if (algorithm === 'X25519' || algorithm === 'Ed25519') {
    if (buf.length !== 32) return fail('invalid_public_key_length');
    if (buf.every(b => b === 0)) return fail('invalid_public_key');
  } else if (algorithm === 'P-256') {
    if (buf.length !== 65) return fail('invalid_public_key_length');
    if (!isOnP256Curve(buf)) return fail('invalid_public_key');
  } else {
    return fail('invalid_algorithm');
  }
  return { ok: true, bytes: buf };
}

function fingerprintFor(algorithm, publicKey) {
  if (!ALGORITHMS.includes(algorithm) && algorithm !== 'Ed25519')
    return fail('invalid_algorithm');
  const checked = validatePublicKey(algorithm, publicKey);
  if (!checked.ok) return checked;
  const hash = crypto.createHash('sha256')
    .update(FINGERPRINT_DOMAIN, 'utf8').update('\0')
    .update(algorithm, 'utf8').update('\0')
    .update(checked.bytes)
    .digest('hex');
  // عرض مقروء: مجموعات من 4 حروف hex مفصولة بمسافة.
  const formatted = hash.replace(/(.{4})(?=.)/g, '$1 ');
  return { ok: true, fingerprint: hash, formatted };
}

// --- توقيع الـsigned prekey ---
// الـpayload اللي مفتاح التوقيع بيوقّع عليه، بالترتيب، وكل حقل مسبوق
// بطوله (4 بايت big-endian) عشان ما يحصلش التباس حدود:
//   domain | userId | deviceId | registrationId(uint32 BE) |
//   "X25519" | identity public key (32) | signing algorithm |
//   signedPreKey keyId(uint32 BE) | signedPreKey public key (32)
// الربط بالمستخدم/الجهاز/الهوية بيمنع نقل توقيع سليم لحزمة تانية.
// التوقيعات المقبولة: Ed25519 خام (64 بايت) على الـpayload نفسه، أو
// ECDSA P-256 ‏r‖s خام (64 بايت، IEEE P1363) على SHA-256 للـpayload.
// DER وbase64url مرفوضين؛ base64 القياسي الصارم بس.
function lengthPrefixed(bytes) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(bytes.length, 0);
  return Buffer.concat([len, bytes]);
}
function uint32Field(value) {
  const buf = Buffer.alloc(4);
  buf.writeUInt32BE(value, 0);
  return buf;
}
function signedPreKeyPayloadBytes(parts) {
  return Buffer.concat([
    lengthPrefixed(Buffer.from(SIGNED_PREKEY_DOMAIN, 'utf8')),
    lengthPrefixed(Buffer.from(parts.userId, 'utf8')),
    lengthPrefixed(Buffer.from(parts.deviceId, 'utf8')),
    lengthPrefixed(uint32Field(parts.registrationId)),
    lengthPrefixed(Buffer.from('X25519', 'utf8')),
    lengthPrefixed(parts.identityBytes),
    lengthPrefixed(Buffer.from(parts.signingAlgorithm, 'utf8')),
    lengthPrefixed(uint32Field(parts.signedPreKeyId)),
    lengthPrefixed(parts.signedPreKeyBytes)
  ]);
}

// الـpayload الجاهز للتوقيع عند العميل (المفتاح الخاص ما بيخرجش من
// الجهاز؛ العميل يوقّع البايتات دي محليًا ويبعت التوقيع بس).
function signedPreKeySigningPayload(input) {
  if (!isRecord(input)) return fail('invalid_signed_prekey');
  const fields = checkFields(input, new Set([
    'userId', 'deviceId', 'registrationId', 'identityPublicKey',
    'signingAlgorithm', 'signedPreKeyId', 'signedPreKeyPublicKey'
  ]));
  if (!fields.ok) return fields;
  if (!isValidUserId(input.userId)) return fail('invalid_user_id');
  if (!isValidDeviceId(input.deviceId)) return fail('invalid_device_id');
  if (!Number.isInteger(input.registrationId)
    || input.registrationId < REGISTRATION_ID_MIN
    || input.registrationId > REGISTRATION_ID_MAX)
    return fail('invalid_registration_id');
  if (!SIGNING_ALGORITHMS.includes(input.signingAlgorithm))
    return fail('invalid_algorithm');
  if (!isValidKeyId(input.signedPreKeyId)) return fail('invalid_signed_prekey');
  const identity = validatePublicKey('X25519', input.identityPublicKey);
  if (!identity.ok) return identity;
  const signed = validatePublicKey('X25519', input.signedPreKeyPublicKey);
  if (!signed.ok) return fail('invalid_signed_prekey');
  return {
    ok: true,
    payload: signedPreKeyPayloadBytes({
      userId: input.userId,
      deviceId: input.deviceId,
      registrationId: input.registrationId,
      identityBytes: identity.bytes,
      signingAlgorithm: input.signingAlgorithm,
      signedPreKeyId: input.signedPreKeyId,
      signedPreKeyBytes: signed.bytes
    })
  };
}

function signingKeyObject(algorithm, bytes) {
  if (algorithm === 'Ed25519') {
    return crypto.createPublicKey({
      key: { kty: 'OKP', crv: 'Ed25519', x: bytes.toString('base64url') },
      format: 'jwk'
    });
  }
  return crypto.createPublicKey({
    key: {
      kty: 'EC', crv: 'P-256',
      x: bytes.subarray(1, 33).toString('base64url'),
      y: bytes.subarray(33, 65).toString('base64url')
    },
    format: 'jwk'
  });
}

// تحقق فعلي من التوقيع؛ أي استثناء أو عدم تطابق = غير صالح.
function signatureIsValid(parts) {
  try {
    const payload = signedPreKeyPayloadBytes(parts);
    const key = signingKeyObject(parts.signingAlgorithm, parts.signingBytes);
    if (parts.signingAlgorithm === 'Ed25519')
      return crypto.verify(null, payload, key, parts.signatureBytes);
    return crypto.verify('sha256', payload,
      { key, dsaEncoding: 'ieee-p1363' }, parts.signatureBytes);
  } catch (_) {
    return false;
  }
}

// تحقق مستقل من توقيع signed prekey لحزمة معروضة (للمراجعة/العميل).
function verifySignedPreKeySignature(input) {
  if (!isRecord(input)) return fail('invalid_signed_prekey');
  const fields = checkFields(input, new Set([
    'userId', 'deviceId', 'registrationId', 'identityPublicKey',
    'signingKey', 'signedPreKey'
  ]));
  if (!fields.ok) return fields;
  const checked = validateSignedPreKeyParts(input);
  if (!checked.ok) return checked;
  return { ok: true, valid: signatureIsValid(checked.parts) };
}

// تجميع والتحقق الشكلي من أجزاء التوقيع المشتركة بين التسجيل والتحقق
// المستقل. بيرجع أجزاء جاهزة لـsignatureIsValid ونسخًا نظيفة للتخزين.
function validateSignedPreKeyParts(input) {
  if (!isValidUserId(input.userId)) return fail('invalid_user_id');
  if (!isValidDeviceId(input.deviceId)) return fail('invalid_device_id');
  if (!Number.isInteger(input.registrationId)
    || input.registrationId < REGISTRATION_ID_MIN
    || input.registrationId > REGISTRATION_ID_MAX)
    return fail('invalid_registration_id');
  const identity = validatePublicKey('X25519', input.identityPublicKey);
  if (!identity.ok) return identity;

  if (!isRecord(input.signingKey)) return fail('invalid_signing_key');
  let fields = checkFields(input.signingKey, KEY_FIELDS);
  if (!fields.ok) return fields;
  // التقاط القيم البدائية مرة واحدة: اللي اتفحص هو اللي هيتخزن.
  const signingAlgorithm = input.signingKey.algorithm;
  const signingPublicKey = input.signingKey.publicKey;
  if (!SIGNING_ALGORITHMS.includes(signingAlgorithm))
    return fail('invalid_algorithm');
  const signing = validatePublicKey(signingAlgorithm, signingPublicKey);
  if (!signing.ok) return fail('invalid_signing_key');

  if (!isRecord(input.signedPreKey)) return fail('invalid_signed_prekey');
  fields = checkFields(input.signedPreKey, SIGNED_PREKEY_FIELDS);
  if (!fields.ok) return fields;
  const signedKeyId = input.signedPreKey.keyId;
  const signedPublicKey = input.signedPreKey.publicKey;
  const signature = input.signedPreKey.signature;
  if (!isValidKeyId(signedKeyId))
    return fail('invalid_signed_prekey');
  const signed = validatePublicKey('X25519', signedPublicKey);
  if (!signed.ok) return fail('invalid_signed_prekey');
  const signatureBytes = decodeBase64Strict(signature);
  if (!signatureBytes || signatureBytes.length !== 64)
    return fail('invalid_signature');

  return {
    ok: true,
    signingKey: { algorithm: signingAlgorithm, publicKey: signingPublicKey },
    signedPreKey: {
      keyId: signedKeyId, publicKey: signedPublicKey, signature
    },
    parts: {
      userId: input.userId,
      deviceId: input.deviceId,
      registrationId: input.registrationId,
      identityBytes: identity.bytes,
      signingAlgorithm,
      signingBytes: signing.bytes,
      signedPreKeyId: signedKeyId,
      signedPreKeyBytes: signed.bytes,
      signatureBytes
    }
  };
}

// التحقق من قائمة one-time prekeys: شكل كل عنصر، حدود العدد، وتفرد
// المعرّفات والمفاتيح داخل القائمة. ما بيعدلش أي حالة.
function validateOneTimePreKeys(list, maxCount, allowEmpty) {
  if (!Array.isArray(list)) return fail('invalid_one_time_prekey');
  if (list.length > maxCount) return fail('one_time_prekey_limit');
  if (!allowEmpty && list.length === 0) return fail('invalid_one_time_prekey');
  const seenIds = new Set();
  const seenKeys = new Set();
  const out = [];
  for (const entry of list.slice()) {
    if (!isRecord(entry)) return fail('invalid_one_time_prekey');
    const fields = checkFields(entry, ONE_TIME_PREKEY_FIELDS);
    if (!fields.ok) return fields;
    const keyId = entry.keyId;
    const publicKey = entry.publicKey;
    if (!isValidKeyId(keyId)) return fail('invalid_one_time_prekey');
    const key = validatePublicKey('X25519', publicKey);
    if (!key.ok) return fail('invalid_one_time_prekey');
    if (seenIds.has(keyId)) return fail('duplicate_key_id');
    if (seenKeys.has(publicKey)) return fail('duplicate_public_key');
    seenIds.add(keyId);
    seenKeys.add(publicKey);
    out.push({ keyId, publicKey });
  }
  return { ok: true, oneTimePreKeys: out };
}

// التحقق الكامل من بيانات جهاز قديم (legacy) قبل أي تخزين. بيرجع نسخة
// نظيفة بالحقول المسموحة بس، أو كود خطأ ثابت.
function validateDeviceInput(input) {
  if (!isRecord(input)) return fail('invalid_device');
  const fields = checkFields(input, DEVICE_FIELDS);
  if (!fields.ok) return fields;
  const deviceId = input.deviceId;
  const algorithm = input.algorithm;
  const publicKey = input.publicKey;
  if (!isValidDeviceId(deviceId)) return fail('invalid_device_id');
  if (!ALGORITHMS.includes(algorithm)) return fail('invalid_algorithm');
  const key = validatePublicKey(algorithm, publicKey);
  if (!key.ok) return key;
  const reg = input.registrationId;
  if (!Number.isInteger(reg) || reg < REGISTRATION_ID_MIN || reg > REGISTRATION_ID_MAX)
    return fail('invalid_registration_id');
  const fp = fingerprintFor(algorithm, publicKey);
  return {
    ok: true,
    device: {
      deviceId,
      algorithm,
      publicKey,
      registrationId: reg,
      fingerprint: fp.fingerprint
    }
  };
}

// التحقق الكامل من حزمة مفاتيح جهاز قبل أي تخزين، شاملًا التحقق الفعلي
// من توقيع الـsigned prekey وتفرد كل المفاتيح داخل الحزمة.
// maxOneTimePreKeys هنا حد القائمة المرفقة (دفعة تسجيل أو snapshot).
function validateBundleInput(userId, input, maxOneTimePreKeys) {
  if (!isRecord(input)) return fail('invalid_bundle');
  const fields = checkFields(input, BUNDLE_FIELDS);
  if (!fields.ok) return fields;
  const deviceId = input.deviceId;
  const registrationId = input.registrationId;
  if (!isValidDeviceId(deviceId)) return fail('invalid_device_id');
  if (!Number.isInteger(registrationId)
    || registrationId < REGISTRATION_ID_MIN
    || registrationId > REGISTRATION_ID_MAX)
    return fail('invalid_registration_id');

  // هوية الاتفاق: X25519 حصرًا في الحزم.
  if (!isRecord(input.identityKey)) return fail('invalid_public_key');
  const identityFields = checkFields(input.identityKey, KEY_FIELDS);
  if (!identityFields.ok) return identityFields;
  if (input.identityKey.algorithm !== 'X25519') return fail('invalid_algorithm');
  const identityPublicKey = input.identityKey.publicKey;
  const identity = validatePublicKey('X25519', identityPublicKey);
  if (!identity.ok) return identity;

  const parts = validateSignedPreKeyParts({
    userId,
    deviceId,
    registrationId,
    identityPublicKey,
    signingKey: input.signingKey,
    signedPreKey: input.signedPreKey
  });
  if (!parts.ok) return parts;
  if (!signatureIsValid(parts.parts)) return fail('invalid_signature');

  const otps = validateOneTimePreKeys(
    input.oneTimePreKeys === undefined ? [] : input.oneTimePreKeys,
    maxOneTimePreKeys, true);
  if (!otps.ok) return otps;

  // كل مفاتيح الحزمة مختلفة البايتات، مهما اختلف الدور/الخوارزمية:
  // إعادة استخدام نفس المادة كمفتاح هوية وتوقيع وprekey مرفوضة.
  const allKeys = [
    identityPublicKey,
    parts.signingKey.publicKey,
    parts.signedPreKey.publicKey,
    ...otps.oneTimePreKeys.map(k => k.publicKey)
  ];
  if (new Set(allKeys).size !== allKeys.length)
    return fail('duplicate_public_key');

  const fp = fingerprintFor('X25519', identityPublicKey);
  return {
    ok: true,
    device: {
      deviceId,
      algorithm: 'X25519',
      publicKey: identityPublicKey,
      registrationId,
      fingerprint: fp.fingerprint,
      bundle: {
        signingKey: parts.signingKey,
        signedPreKey: parts.signedPreKey,
        oneTimePreKeys: otps.oneTimePreKeys
      }
    }
  };
}

// كل المفاتيح العامة المسجلة لجهاز (كل الأدوار) لفحص إعادة الاستخدام
// بين أجهزة نفس المستخدم. عبر مستخدمين مختلفين ما بنرفضش، عشان الرفض
// ما يبقاش وسيلة لمعرفة مفاتيح ناس تانية.
function recordPublicKeys(record) {
  const keys = [record.publicKey];
  if (record.bundle) {
    keys.push(record.bundle.signingKey.publicKey);
    keys.push(record.bundle.signedPreKey.publicKey);
    for (const otp of record.bundle.oneTimePreKeys.values())
      keys.push(otp.publicKey);
  }
  return keys;
}
function normalizedPublicKeys(device) {
  const keys = [device.publicKey];
  if (device.bundle) {
    keys.push(device.bundle.signingKey.publicKey);
    keys.push(device.bundle.signedPreKey.publicKey);
    for (const otp of device.bundle.oneTimePreKeys) keys.push(otp.publicKey);
  }
  return keys;
}
function duplicatesOtherDevice(devices, candidateKeys, ownDeviceId) {
  if (!devices) return false;
  const candidate = new Set(candidateKeys);
  for (const other of devices.values()) {
    if (other.deviceId === ownDeviceId) continue;
    for (const key of recordPublicKeys(other))
      if (candidate.has(key)) return true;
  }
  return false;
}

function copyDevice(userId, record) {
  return Object.freeze({
    userId,
    deviceId: record.deviceId,
    algorithm: record.algorithm,
    publicKey: record.publicKey,
    registrationId: record.registrationId,
    fingerprint: record.fingerprint,
    // وجود حزمة بس؛ مفاتيح الحزمة نفسها ما بتطلعش من getDevices،
    // والـone-time prekeys بالذات ما تتسردش — بتطلع بـclaim بس.
    hasBundle: Boolean(record.bundle),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt
  });
}

function bundleSummary(record) {
  if (!record.bundle) return null;
  return Object.freeze({
    signingAlgorithm: record.bundle.signingKey.algorithm,
    signedPreKeyId: record.bundle.signedPreKey.keyId,
    oneTimePreKeysRemaining: record.bundle.oneTimePreKeys.size
  });
}

function createKeyDirectory(options) {
  const opts = options || {};
  let maxDevices = DEFAULT_MAX_DEVICES;
  if (opts.maxDevicesPerUser !== undefined) {
    if (!Number.isInteger(opts.maxDevicesPerUser)
      || opts.maxDevicesPerUser < 1 || opts.maxDevicesPerUser > MAX_DEVICES_CAP)
      throw new RangeError('maxDevicesPerUser must be an integer 1..' + MAX_DEVICES_CAP);
    maxDevices = opts.maxDevicesPerUser;
  }
  let maxOneTimePreKeys = DEFAULT_MAX_ONE_TIME_PREKEYS;
  if (opts.maxOneTimePreKeysPerDevice !== undefined) {
    if (!Number.isInteger(opts.maxOneTimePreKeysPerDevice)
      || opts.maxOneTimePreKeysPerDevice < 1
      || opts.maxOneTimePreKeysPerDevice > MAX_ONE_TIME_PREKEYS_CAP)
      throw new RangeError(
        'maxOneTimePreKeysPerDevice must be an integer 1..' + MAX_ONE_TIME_PREKEYS_CAP);
    maxOneTimePreKeys = opts.maxOneTimePreKeysPerDevice;
  }
  let maxOneTimePreKeyBatch = Math.min(
    DEFAULT_MAX_ONE_TIME_PREKEY_BATCH, maxOneTimePreKeys);
  if (opts.maxOneTimePreKeysPerBatch !== undefined) {
    if (!Number.isInteger(opts.maxOneTimePreKeysPerBatch)
      || opts.maxOneTimePreKeysPerBatch < 1
      || opts.maxOneTimePreKeysPerBatch > MAX_ONE_TIME_PREKEYS_CAP
      || opts.maxOneTimePreKeysPerBatch > maxOneTimePreKeys)
      throw new RangeError(
        'maxOneTimePreKeysPerBatch must be an integer 1..maxOneTimePreKeysPerDevice');
    maxOneTimePreKeyBatch = opts.maxOneTimePreKeysPerBatch;
  }
  const now = typeof opts.now === 'function' ? opts.now : () => new Date().toISOString();
  // userId -> Map(deviceId -> record)؛ record.bundle إما null (جهاز
  // قديم) أو {signingKey, signedPreKey, oneTimePreKeys: Map(keyId->key)}.
  let users = new Map();

  function toRecord(device, existing) {
    const ts = now();
    return {
      deviceId: device.deviceId,
      algorithm: device.algorithm,
      publicKey: device.publicKey,
      registrationId: device.registrationId,
      fingerprint: device.fingerprint,
      bundle: device.bundle ? {
        signingKey: { ...device.bundle.signingKey },
        signedPreKey: { ...device.bundle.signedPreKey },
        oneTimePreKeys: new Map(
          device.bundle.oneTimePreKeys.map(k => [k.keyId, { ...k }]))
      } : null,
      createdAt: existing ? existing.createdAt : ts,
      updatedAt: ts
    };
  }

  function putLegacy(userId, input, mustExist) {
    if (!isValidUserId(userId)) return fail('invalid_user_id');
    const checked = validateDeviceInput(input);
    if (!checked.ok) return checked;
    const device = checked.device;
    const devices = users.get(userId);
    const existing = devices ? devices.get(device.deviceId) : undefined;
    if (mustExist && !existing) return fail('device_not_found');
    // تسجيل قديم فوق جهاز له حزمة كان هيمسح الحزمة بصمت (تخفيض)؛
    // مرفوض — الحذف الصريح أو تسجيل حزمة جديدة هما الطريق.
    if (existing && existing.bundle) return fail('bundle_exists');
    if (!existing && devices && devices.size >= maxDevices)
      return fail('device_limit');
    if (duplicatesOtherDevice(devices, [device.publicKey], device.deviceId))
      return fail('duplicate_public_key');
    const record = toRecord(device, existing);
    if (!devices) users.set(userId, new Map([[device.deviceId, record]]));
    else devices.set(device.deviceId, record);
    return {
      ok: true,
      created: !existing,
      replaced: Boolean(existing),
      device: copyDevice(userId, record)
    };
  }

  // قرار السماح من المستدعي حصرًا: canAccess(requesterId, userId) لازم
  // ترجع true صراحة، وأي حاجة تانية (غيابها، false، قيمة truthy، أو
  // استثناء) معناها رفض. بيتنادى قبل أي فحص وجود عشان الرد يبقى واحد.
  function isAllowed(request) {
    try {
      return typeof request.canAccess === 'function'
        && request.canAccess(request.requesterId, request.userId) === true;
    } catch (_) {
      return false;
    }
  }

  // سحب حزمة جهاز واحد واستهلاك one-time prekey واحد (أصغر معرّف) في
  // نفس العملية المتزامنة؛ مفيش await ولا callback بين الحذف والتسليم.
  function claimRecord(userId, record) {
    let oneTimePreKey = null;
    const otps = record.bundle.oneTimePreKeys;
    if (otps.size) {
      let smallest = Infinity;
      for (const keyId of otps.keys()) if (keyId < smallest) smallest = keyId;
      const taken = otps.get(smallest);
      otps.delete(smallest);
      oneTimePreKey = Object.freeze({ keyId: taken.keyId, publicKey: taken.publicKey });
    }
    return Object.freeze({
      userId,
      deviceId: record.deviceId,
      registrationId: record.registrationId,
      fingerprint: record.fingerprint,
      identityKey: Object.freeze({
        algorithm: 'X25519', publicKey: record.publicKey
      }),
      signingKey: Object.freeze({ ...record.bundle.signingKey }),
      signedPreKey: Object.freeze({ ...record.bundle.signedPreKey }),
      // null لما الـOTPs تخلص: الحزمة لسه صالحة بالـsigned prekey بس
      // (على طريقة Signal)، والعميل يقرر يقبل ولا يستنى تجديد.
      oneTimePreKey
    });
  }

  return Object.freeze({
    maxDevicesPerUser: maxDevices,
    maxOneTimePreKeysPerDevice: maxOneTimePreKeys,
    maxOneTimePreKeysPerBatch: maxOneTimePreKeyBatch,

    // تسجيل جهاز قديم: جديد أو استبدال لنفس deviceId (زي إعادة تثبيت).
    registerDevice(userId, input) { return putLegacy(userId, input, false); },

    // استبدال صريح: لازم الجهاز يكون موجود أصلًا.
    replaceDevice(userId, input) { return putLegacy(userId, input, true); },

    // تسجيل/استبدال حزمة مفاتيح جهاز كاملة: هوية اتفاق X25519، هوية
    // توقيع Ed25519 أو P-256، signed prekey موقّع ومتحقق منه، ودفعة
    // one-time prekeys اختيارية. الاستبدال بيبدّل الحزمة كلها ذريًا
    // (بعد نجاح كل التحققات) وبيحتفظ بـcreatedAt. ترقية جهاز قديم
    // لحزمة ماشية من هنا برضه.
    registerDeviceBundle(userId, input) {
      if (!isValidUserId(userId)) return fail('invalid_user_id');
      const checked = validateBundleInput(userId, input, maxOneTimePreKeyBatch);
      if (!checked.ok) return checked;
      const device = checked.device;
      const devices = users.get(userId);
      const existing = devices ? devices.get(device.deviceId) : undefined;
      if (!existing && devices && devices.size >= maxDevices)
        return fail('device_limit');
      if (duplicatesOtherDevice(
        devices, normalizedPublicKeys(device), device.deviceId))
        return fail('duplicate_public_key');
      const record = toRecord(device, existing);
      if (!devices) users.set(userId, new Map([[device.deviceId, record]]));
      else devices.set(device.deviceId, record);
      return {
        ok: true,
        created: !existing,
        replaced: Boolean(existing),
        device: copyDevice(userId, record),
        bundle: bundleSummary(record)
      };
    },

    // تجديد/استبدال الـsigned prekey لجهاز له حزمة: توقيع جديد صحيح من
    // نفس مفتاح التوقيع المسجل، وبمعرّف ومفتاح جديدين فعلًا. أي فشل
    // بيخلي الـsigned prekey الحالي زي ما هو.
    replaceSignedPreKey(userId, deviceId, signedPreKey) {
      if (!isValidUserId(userId)) return fail('invalid_user_id');
      if (!isValidDeviceId(deviceId)) return fail('invalid_device_id');
      const devices = users.get(userId);
      const record = devices ? devices.get(deviceId) : undefined;
      if (!record) return fail('device_not_found');
      if (!record.bundle) return fail('bundle_not_found');
      const parts = validateSignedPreKeyParts({
        userId,
        deviceId,
        registrationId: record.registrationId,
        identityPublicKey: record.publicKey,
        signingKey: record.bundle.signingKey,
        signedPreKey
      });
      if (!parts.ok) return parts;
      if (!signatureIsValid(parts.parts)) return fail('invalid_signature');
      const current = record.bundle.signedPreKey;
      if (parts.signedPreKey.keyId === current.keyId
        || parts.signedPreKey.publicKey === current.publicKey)
        return fail('signed_prekey_reused');
      const ownKeys = recordPublicKeys(record)
        .filter(k => k !== current.publicKey);
      if (ownKeys.includes(parts.signedPreKey.publicKey)
        || duplicatesOtherDevice(devices, [parts.signedPreKey.publicKey], deviceId))
        return fail('duplicate_public_key');
      record.bundle.signedPreKey = { ...parts.signedPreKey };
      record.updatedAt = now();
      return {
        ok: true,
        signedPreKey: Object.freeze({ ...record.bundle.signedPreKey }),
        bundle: bundleSummary(record)
      };
    },

    // إضافة دفعة one-time prekeys لجهاز له حزمة (تجديد المخزون).
    // الدفعة كلها بتتفحص قبل أي إضافة: فشل أي عنصر = مفيش حاجة اتضافت.
    addOneTimePreKeys(userId, deviceId, list) {
      if (!isValidUserId(userId)) return fail('invalid_user_id');
      if (!isValidDeviceId(deviceId)) return fail('invalid_device_id');
      const devices = users.get(userId);
      const record = devices ? devices.get(deviceId) : undefined;
      if (!record) return fail('device_not_found');
      if (!record.bundle) return fail('bundle_not_found');
      const checked = validateOneTimePreKeys(list, maxOneTimePreKeyBatch, false);
      if (!checked.ok) return checked;
      const existing = record.bundle.oneTimePreKeys;
      if (existing.size + checked.oneTimePreKeys.length > maxOneTimePreKeys)
        return fail('one_time_prekey_limit');
      for (const otp of checked.oneTimePreKeys)
        if (existing.has(otp.keyId)) return fail('duplicate_key_id');
      const candidateKeys = checked.oneTimePreKeys.map(k => k.publicKey);
      const ownKeys = new Set(recordPublicKeys(record));
      if (candidateKeys.some(k => ownKeys.has(k))
        || duplicatesOtherDevice(devices, candidateKeys, deviceId))
        return fail('duplicate_public_key');
      for (const otp of checked.oneTimePreKeys)
        existing.set(otp.keyId, { ...otp });
      record.updatedAt = now();
      return {
        ok: true,
        added: checked.oneTimePreKeys.length,
        bundle: bundleSummary(record)
      };
    },

    // حالة حزمة الجهاز لصاحبه (المستدعي يتحقق إنه صاحب الحساب):
    // أعداد ومعرّفات بس، من غير أي مفتاح.
    preKeyStatus(userId, deviceId) {
      if (!isValidUserId(userId)) return fail('invalid_user_id');
      if (!isValidDeviceId(deviceId)) return fail('invalid_device_id');
      const devices = users.get(userId);
      const record = devices ? devices.get(deviceId) : undefined;
      if (!record) return fail('device_not_found');
      return {
        ok: true,
        deviceId,
        hasBundle: Boolean(record.bundle),
        bundle: bundleSummary(record)
      };
    },

    // حذف جهاز وحزمته كلها (signed + one-time prekeys). حذف جهاز مش
    // موجود عملية ناجحة بلا أثر (idempotent).
    removeDevice(userId, deviceId) {
      if (!isValidUserId(userId)) return fail('invalid_user_id');
      if (!isValidDeviceId(deviceId)) return fail('invalid_device_id');
      const devices = users.get(userId);
      const removed = devices ? devices.delete(deviceId) : false;
      if (devices && devices.size === 0) users.delete(userId);
      return { ok: true, removed };
    },

    // قراءة أجهزة مستخدم (هوية الاتفاق بس + وجود حزمة). قرار السماح من
    // المستدعي حصرًا والرفض fail closed بنفس الرد للموجود والمش موجود.
    getDevices(request) {
      const req = request || {};
      if (!isAllowed(req)) return fail('forbidden');
      if (!isValidUserId(req.userId)) return fail('invalid_user_id');
      const devices = users.get(req.userId);
      const list = devices
        ? [...devices.values()]
          .sort((a, b) => (a.deviceId < b.deviceId ? -1 : 1))
          .map(record => copyDevice(req.userId, record))
        : [];
      return { ok: true, devices: list };
    },

    // سحب حزمة جهاز واحد بعينه، مع استهلاك one-time prekey واحد ذريًا
    // لو موجود. الرفض (forbidden) واحد سواء المستخدم/الجهاز/الحزمة
    // موجودين ولا لأ، والـOTP ما بيستهلكش في أي محاولة مرفوضة.
    claimPreKeyBundle(request) {
      const req = request || {};
      if (!isAllowed(req)) return fail('forbidden');
      if (!isValidUserId(req.userId)) return fail('invalid_user_id');
      if (!isValidDeviceId(req.deviceId)) return fail('invalid_device_id');
      const devices = users.get(req.userId);
      const record = devices ? devices.get(req.deviceId) : undefined;
      if (!record) return fail('device_not_found');
      if (!record.bundle) return fail('bundle_not_found');
      return { ok: true, bundle: claimRecord(req.userId, record) };
    },

    // سحب حزم كل أجهزة المستخدم اللي لها حزم (مرتبة بـdeviceId)، مع
    // استهلاك OTP واحد من كل جهاز. الأجهزة القديمة من غير حزمة بتتخطى.
    claimPreKeyBundles(request) {
      const req = request || {};
      if (!isAllowed(req)) return fail('forbidden');
      if (!isValidUserId(req.userId)) return fail('invalid_user_id');
      const devices = users.get(req.userId);
      const bundles = devices
        ? [...devices.values()]
          .filter(record => record.bundle)
          .sort((a, b) => (a.deviceId < b.deviceId ? -1 : 1))
          .map(record => claimRecord(req.userId, record))
        : [];
      return { ok: true, bundles };
    },

    // لقطة للحفظ الدائم عند المستدعي: مفاتيح عامة وتوقيعات بس، شاملة
    // الـone-time prekeys المتبقية (اللي اتستهلكت مش موجودة أصلًا).
    // النسخة 2؛ الاسترجاع بيقبل 1 (قديمة من غير حزم) و2.
    snapshot() {
      // من غير prototype عشان userId زي "__proto__" ما يضيعش/يلوثش.
      const out = Object.create(null);
      for (const [userId, devices] of users) {
        out[userId] = [...devices.values()]
          .sort((a, b) => (a.deviceId < b.deviceId ? -1 : 1))
          .map(record => ({
            deviceId: record.deviceId,
            algorithm: record.algorithm,
            publicKey: record.publicKey,
            registrationId: record.registrationId,
            createdAt: record.createdAt,
            updatedAt: record.updatedAt,
            bundle: record.bundle ? {
              signingKey: { ...record.bundle.signingKey },
              signedPreKey: { ...record.bundle.signedPreKey },
              oneTimePreKeys: [...record.bundle.oneTimePreKeys.values()]
                .sort((a, b) => a.keyId - b.keyId)
                .map(k => ({ ...k }))
            } : null
          }));
      }
      return { version: 2, users: out };
    },

    // استرجاع لقطة: إعادة تحقق كاملة من كل جهاز وحزمة (شاملًا توقيعات
    // الـsigned prekeys وحدود الـOTP وتفرد المفاتيح)، والتبديل ذري —
    // لقطة فيها أي غلط ما بتغيرش الحالة الحالية خالص.
    restore(snapshot) {
      if (!isRecord(snapshot)) return fail('invalid_snapshot');
      const topFields = checkFields(snapshot, new Set(['version', 'users']));
      if (!topFields.ok) return fail('invalid_snapshot');
      if (snapshot.version !== 1 && snapshot.version !== 2)
        return fail('invalid_snapshot');
      if (!isRecord(snapshot.users)) return fail('invalid_snapshot');
      const entries = Object.entries(snapshot.users);
      if (entries.length > MAX_SNAPSHOT_USERS) return fail('invalid_snapshot');

      const next = new Map();
      for (const [userId, list] of entries) {
        if (!isValidUserId(userId) || !Array.isArray(list)
          || list.length > maxDevices)
          return fail('invalid_snapshot');
        const devices = new Map();
        for (const entry of list) {
          if (!isRecord(entry)) return fail('invalid_snapshot');
          const allowed = new Set([
            ...DEVICE_FIELDS, 'createdAt', 'updatedAt',
            ...(snapshot.version === 2 ? ['bundle'] : [])
          ]);
          if (!checkFields(entry, allowed).ok) return fail('invalid_snapshot');
          for (const ts of [entry.createdAt, entry.updatedAt]) {
            if (ts !== undefined
              && (typeof ts !== 'string' || ts.length === 0 || ts.length > 64))
              return fail('invalid_snapshot');
          }

          let device;
          if (snapshot.version === 2 && entry.bundle != null) {
            if (!isRecord(entry.bundle)
              || !checkFields(entry.bundle, SNAPSHOT_BUNDLE_FIELDS).ok
              || !Array.isArray(entry.bundle.oneTimePreKeys))
              return fail('invalid_snapshot');
            const checked = validateBundleInput(userId, {
              deviceId: entry.deviceId,
              registrationId: entry.registrationId,
              identityKey: {
                algorithm: entry.algorithm, publicKey: entry.publicKey
              },
              signingKey: entry.bundle.signingKey,
              signedPreKey: entry.bundle.signedPreKey,
              oneTimePreKeys: entry.bundle.oneTimePreKeys
            }, maxOneTimePreKeys);
            if (!checked.ok) return fail('invalid_snapshot');
            device = checked.device;
          } else {
            if (snapshot.version === 2
              && entry.bundle !== undefined && entry.bundle !== null)
              return fail('invalid_snapshot');
            const checked = validateDeviceInput({
              deviceId: entry.deviceId,
              algorithm: entry.algorithm,
              publicKey: entry.publicKey,
              registrationId: entry.registrationId
            });
            if (!checked.ok) return fail('invalid_snapshot');
            device = { ...checked.device, bundle: null };
          }

          if (devices.has(device.deviceId)) return fail('invalid_snapshot');
          if (duplicatesOtherDevice(
            devices, normalizedPublicKeys(device), device.deviceId))
            return fail('invalid_snapshot');
          const record = toRecord(device, null);
          record.createdAt = entry.createdAt !== undefined ? entry.createdAt : record.createdAt;
          record.updatedAt = entry.updatedAt !== undefined ? entry.updatedAt : record.updatedAt;
          devices.set(device.deviceId, record);
        }
        if (devices.size) next.set(userId, devices);
      }
      users = next;
      return { ok: true };
    }
  });
}

module.exports = {
  createKeyDirectory,
  fingerprintFor,
  validateDeviceInput,
  signedPreKeySigningPayload,
  verifySignedPreKeySignature,
  ALGORITHMS,
  SIGNING_ALGORITHMS,
  DEFAULT_MAX_DEVICES,
  DEFAULT_MAX_ONE_TIME_PREKEYS,
  DEFAULT_MAX_ONE_TIME_PREKEY_BATCH,
  REGISTRATION_ID_MIN,
  REGISTRATION_ID_MAX,
  KEY_ID_MIN,
  KEY_ID_MAX
};
