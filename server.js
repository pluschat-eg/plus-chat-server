// بلس شات — سيرفر رسائل ومكالمات (Node.js) — v1.1.0
// محادثات فردية ومجموعات وحالات وصور ورسائل صوتية وتفاعلات وحضور (متصل/بيكتب)
// التخزين: PostgreSQL لو DATABASE_URL موجودة، وملف JSON لو مش موجودة (storage.js)
// تشغيل: node server.js   (المنفذ من PORT أو 8787)
const http = require('http');
const net = require('net');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { createStorage } = require('./storage');
const { createFcm } = require('./fcm');
const { createTurn } = require('./turn');
const { createWsHub } = require('./ws');
const appUpdates = require('./updates');
const SERVER_VERSION = require('./package.json').version;
const { createMailer } = require('./mail');
const { createKeyDirectory } = require('./e2ee');
const { createGroupCallService } = require('./group-call-service');
const { createObjectStorage } = require('./object-storage');

const PORT = process.env.PORT || 8787;
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data.json');
const MAX_MEDIA = 2800000; // base64 ≈ ملف ٢MB
const MAX_PHOTO = 160000; // 512x512 JPEG base64 مع حد حجم // حروف base64 لصورة البروفايل // حروف base64 (~675KB) للصورة/الصوت الواحد
const MAX_STATUS_AUDIO = 1400000; // base64 ≈ ١MB صوت مرافق للحالة (موسيقى/تعليق قصير)
const MAX_STATUS_THUMB = 70000;
const MAX_STATUS_VIDEO_BYTES = 2050000; // ملف MP4 بعد الضغط
const MAX_STATUS_VIDEO_SEC = 31; // ٣٠ + هامش تقريب المدة // مصغرة الحالة زي مصغرة الرسالة بالظبط
const MAX_STATUS_MENTIONS = 20;
// مكتبة ملصقات المستخدم المتزامنة مع حسابه (خاصة بيه بس، على
// user.stickerLib): حدود صارمة عشان ما تتحولش لتخزين ملفات عام.
const MAX_STICKER_ITEMS = 60;
const MAX_STICKER_MEDIA = 550 * 1024; // حروف base64 (~550KB) للملصق الواحد
const MAX_STICKER_IDS = 200; // favorites وdeletedIds كل واحدة لوحدها
// جسم PUT مكتبة كاملة ممكن يوصل ٦٠×٥٥٠KB، فحد الجسم الأكبر ده
// لنهاية الملصقات بس (وبعد المصادقة)، وباقي النهايات على MAX_BODY.
const MAX_STICKER_LIB_BODY =
  MAX_STICKER_ITEMS * (MAX_STICKER_MEDIA + 1024) + 65536;
const STICKER_LIB_GET_PER_HOUR = 300;
const STICKER_LIB_PUT_PER_HOUR = 60;
const STATUS_TTL = 24 * 60 * 60 * 1000;
const ADMIN_KEY = process.env.ADMIN_KEY || ''; // من غيره لوحة التحكم مقفولة تماماً

let db = { users: {}, tokens: {}, messages: [], groups: {}, statuses: [], seq: 0,
  channels: {}, channelPosts: [], communities: {}, calls: [], reports: [],
  settings: null };
const storage = createStorage({ databaseUrl: process.env.DATABASE_URL || '',
  dataFile: DATA_FILE,
  // مرآة الجداول المنظمة وفصل الوسائط من صف الحالة مقفولين
  // افتراضيًا (relational.js/DATA-SEPARATION.md) — التفعيل قرار
  // صريح بمتغير بيئة بعد نسخة احتياطية، والتحميل بيرجع المراجع
  // مهما كان العلم فإطفاؤه rollback آمن.
  dualWrite: process.env.PLUSCHAT_RELATIONAL_DUAL_WRITE === '1',
  mediaSeparation: process.env.PLUSCHAT_MEDIA_SEPARATION === '1' });
// إشعارات FCM: بتشتغل بس لو FIREBASE_SERVICE_ACCOUNT_JSON مضبوط في البيئة
const fcm = createFcm(process.env);
// TURN للمكالمات من متغيرات البيئة (turn.js)؛ من غيره STUN بس
const turn = createTurn(process.env);
// إيميل استرجاع كلمة السر: مزود من البيئة بس (mail.js)؛ من غيره
// الاسترجاع مقفول صراحة بـ503 بدل ما يوعد المستخدم بكود مش هيوصل.
const mailer = createMailer(process.env);
// تخزين وسائط سحابي S3/B2 (object-storage.js): مربوط بالسيرفر لكن
// مقفول عمليًا لحد ما محمد يعمل حساب B2 ويدخل المفاتيح بنفسه في
// Railway؛ من غيرها configured=false والنهايات بترد 503 صريحة.
const mediaStorage = createObjectStorage(process.env);
// تحقق فعلي من TURN عند البدء (Allocate ببيانات البيئة، من غير أسرار
// في اللوج): الصحة هتقول turnVerified بدل الاكتفاء بوجود المتغيرات.
if (turn.configured && turn.verify) turn.verify().catch(() => {});
const CALL_RING_TIMEOUT_MS = parseInt(process.env.CALL_RING_TIMEOUT_MS || '', 10) || 45000;
// إعادة إرسال إشعار المكالمة الواردة لو جهاز المستلم ما أكّدش
// الرنين (ringingAck): إشعار FCM واحد ممكن يضيع أو يتأخر على
// أجهزة مقفولة/موفرة بطارية، والمكالمة بترن 45 ثانية ففي وقت
// لمحاولتين كمان قبل ما تبقى فائتة. قابل للتقصير في الاختبارات.
const CALL_PUSH_RETRY_MS = parseInt(process.env.CALL_PUSH_RETRY_MS || '', 10) || 8000;
// مراحل التشفير والمكالمات الجماعية مربوطة بالسيرفر لكن مقفولة افتراضيًا
// لحد ما عميل الأندرويد وتجربة الأجهزة الحقيقية يجهزوا. التفعيل قرار
// صريح من بيئة السيرفر، مش زر أو وعد للمستخدمين.
const E2EE_DIRECTORY_ENABLED = process.env.PLUSCHAT_E2EE_DIRECTORY === '1';
// المكالمات الجماعية مقفولة افتراضيًا من v1.5.10: واجهة أندرويد
// اتسحبت مؤقتًا بعد عطل v1.5.9 لحد ما تتجرب على موبايل حقيقي.
// التفعيل بعلم بيئة صريح PLUSCHAT_GROUP_CALLS=1 بس.
const GROUP_CALLS_ENABLED = process.env.PLUSCHAT_GROUP_CALLS === '1';
const e2eeDirectory = createKeyDirectory();
let e2eeDirectoryBroken = false;
const groupCallService = createGroupCallService({
  officialUserIds: ['pluschat'],
  callbacks: {
    isGroupMember: (groupId, phone) => !!(db.groups[groupId]
      && db.groups[groupId].members.includes(phone)),
    getUser: (phone) => {
      const u = db.users[phone];
      return u ? { adminBlocked: !!u.adminBlocked, official: phone === 'pluschat' } : null;
    },
    isBlockedEither: (a, b) => isBlockedBy(a, b) || isBlockedBy(b, a),
    isBusyInOneToOneCall: (phone) => !!callBusy(phone),
  },
});
if (GROUP_CALLS_ENABLED) {
  const sweepTimer = setInterval(() => {
    try { groupCallService.sweep(); } catch (e) {}
  }, 15000);
  if (sweepTimer.unref) sweepTimer.unref();
}
function initE2eeDirectory() {
  e2eeDirectoryBroken = false;
  if (!db.e2eeDirectory) return;
  const restored = e2eeDirectory.restore(db.e2eeDirectory);
  if (!restored.ok) {
    // لقطة تالفة: نقفل الدليل وما نكتبش فوقها، بدل مسح مفاتيح الناس بصمت.
    e2eeDirectoryBroken = true;
    logEvent('e2ee_directory_invalid', {});
    return;
  }
  // حسابات اتحذفت/أرقام اتغيرت قبل ربط الدليل: شيل حزمها اليتيمة.
  let pruned = false;
  for (const phone of Object.keys(db.e2eeDirectory.users || {})) {
    if (phone === 'pluschat' || !db.users[phone]) {
      removeE2eeUser(phone);
      pruned = true;
    }
  }
  if (pruned) persistE2eeDirectory();
}
function persistE2eeDirectory() {
  if (e2eeDirectoryBroken) return;
  db.e2eeDirectory = e2eeDirectory.snapshot();
  save();
}
async function persistE2eeDirectoryDurable() {
  persistE2eeDirectory();
  let timer;
  try {
    await Promise.race([
      storage.flush(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('flush-timeout')), 10000);
      }),
    ]);
    return true;
  } catch (e) {
    return false;
  } finally { clearTimeout(timer); }
}
function removeE2eeUser(phone) {
  if (e2eeDirectoryBroken) return;
  const listed = e2eeDirectory.getDevices({
    requesterId: phone, userId: phone, canAccess: () => true });
  if (listed.ok) for (const d of listed.devices)
    e2eeDirectory.removeDevice(phone, d.deviceId);
  persistE2eeDirectory();
}
function removeE2eeDevicesForRevoked(phone, revokedEntries) {
  if (e2eeDirectoryBroken || !revokedEntries.length) return;
  const remaining = new Set(Object.values(db.tokens)
    .filter(e => e && typeof e === 'object' && e.phone === phone && e.e2eeDeviceId)
    .map(e => e.e2eeDeviceId));
  let changed = false;
  for (const e of revokedEntries) {
    if (e && e.e2eeDeviceId && !remaining.has(e.e2eeDeviceId)) {
      e2eeDirectory.removeDevice(phone, e.e2eeDeviceId);
      changed = true;
    }
  }
  if (changed) persistE2eeDirectory();
}

// سجل آمن مختصر (v0.9.1): أسطر منظمة event=... بقيم من قوائم مغلقة
// وأعداد بس — من غير توكنات ولا كلمات مرور ولا أرقام كاملة ولا نصوص
// رسائل أبدًا. أي قيمة بره الشكل المسموح بتتحول لـother احتياطيًا،
// فحتى لو حد مرر قيمة حساسة بالغلط مش هتطلع في السجل.
function logEvent(event, fields) {
  const safe = v => /^[a-z0-9_-]{1,24}$/i.test(String(v)) ? String(v) : 'other';
  const parts = ['event=' + safe(event)];
  for (const k of Object.keys(fields || {}))
    parts.push(safe(k) + '=' + safe(fields[k]));
  console.log(parts.join(' '));
}

function normalizeDb() {
  db.groups = db.groups || {}; db.statuses = db.statuses || [];
  db.channels = db.channels || {}; db.channelPosts = db.channelPosts || [];
  db.communities = db.communities || {}; db.users = db.users || {}; db.calls = db.calls || [];
  db.tokens = db.tokens || {}; db.messages = db.messages || []; db.seq = db.seq || 0;
  db.reports = Array.isArray(db.reports) ? db.reports : [];
  db.settings = (db.settings && typeof db.settings === 'object')
    ? db.settings : {};
  db.settings.maintenance = !!db.settings.maintenance;
  db.settings.maintenanceMsg = String(db.settings.maintenanceMsg || '');
  db.settings.flags = Object.assign(
    { status: true, calls: true, channels: true, communities: true,
      registration: true }, db.settings.flags || {});
  db.passwordResets = (db.passwordResets && typeof db.passwordResets === 'object')
    ? db.passwordResets : {};
  // قيم افتراضية للبيانات القديمة (قبل v0.5.0)
  for (const u of Object.values(db.users)) { delete u.token; // التوكن ما يتخزنش في سجل المستخدم
    u.photo = u.photo || ''; u.blocked = u.blocked || [];
    u.email = typeof u.email === 'string' ? u.email : '';
    u.username = u.username || ''; u.notifPrefs = Object.assign({ enabled: true, dnd: false, hidePreview: false, statusNew: false, online: false, onlineContacts: [], statusContacts: [], muted: [] }, u.notifPrefs || {}); if (!Array.isArray(u.notifPrefs.muted)) u.notifPrefs.muted = []; if (!Array.isArray(u.notifPrefs.onlineContacts)) u.notifPrefs.onlineContacts = []; if (!Array.isArray(u.notifPrefs.statusContacts)) u.notifPrefs.statusContacts = []; u.privacy = Object.assign({ lastSeen: 'all', photo: 'all', about: 'all', calls: 'all', groups: 'all', broadcast: 'all', hideOnline: false,
      freezeLastSeen: false, hideRead: false, hideDelivered: false, hideTyping: false,
      hideRecording: false, hideStatusViews: false, hideVoicePlayed: false,
      hideReadUntilReply: false, hideOnlineNotify: false }, u.privacy || {}); }
  for (const g of Object.values(db.groups)) {
    g.description = g.description || ''; g.photo = g.photo || '';
    g.admins = (g.admins && g.admins.length) ? g.admins : [g.admin];
    if (g.admin && !g.admins.includes(g.admin)) g.admins.unshift(g.admin);
    g.communityId = g.communityId || ''; g.members = g.members || [];
    g.memberSince = (g.memberSince && typeof g.memberSince === 'object') ? g.memberSince : {};
  }
  // الدفعة ٢ (أمان): مفاتيح التوكنات بتتخزن SHA-256 بس، فتسريب ملف
  // البيانات ما يديش جلسات جاهزة. ترحيل مرة واحدة للتوكنات القديمة
  // الصريحة (نفس التوكن يفضل شغال على جهاز صاحبه).
  let tokensMigrated = false;
  if (!db.tokenHashV) {
    const hashed = {};
    for (const tok of Object.keys(db.tokens)) hashed[tokenKey(tok)] = db.tokens[tok];
    db.tokens = hashed;
    db.tokenHashV = 1;
    tokensMigrated = true;
  }
  let statusesChanged = false;
  for (const st of db.statuses) if (normalizeStatus(st)) statusesChanged = true;
  let viewOnceThumbsStripped = false;
  for (const m of db.messages) {
    m.extra = m.extra || ''; m.viewOnce = !!m.viewOnce; m.viewedOnce = !!m.viewedOnce;
    // مصغرة viewOnce بتكشف الصورة قبل الفتح: ما تتخزنش أبدًا،
    // ولو اتخزنت في نسخة قديمة تتمسح عند الإقلاع وتتحفظ المسحة.
    if (m.viewOnce && m.thumb) { m.thumb = ''; viewOnceThumbsStripped = true; }
    m.viewedOnceBy = Array.isArray(m.viewedOnceBy) ? m.viewedOnceBy : [];
    if (m.viewedOnce && m.to && !m.viewedOnceBy.includes(m.to)) m.viewedOnceBy.push(m.to);
    m.disappearSec = m.disappearSec || 0; m.expiresAt = m.expiresAt || null;
    m.pollVotes = m.pollVotes || {};
  }
  return tokensMigrated || statusesChanged || viewOnceThumbsStripped;
}

function save() { storage.scheduleWrite(() => db); }

function send(res, code, obj, opts) {
  if (res.headersSent || res.writableEnded) return;
  const body = JSON.stringify(obj);
  const headers = { 'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Admin-Key, If-None-Match',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS' };
  // ETag للمزامنة الخفيفة (v0.9.0): لو العميل عنده نفس النسخة نرد 304 فاضية
  if (opts && opts.etag) {
    headers.ETag = opts.etag;
    headers['Cache-Control'] = 'private, no-cache';
    if (res._req && res._req.headers['if-none-match'] === opts.etag) {
      res.writeHead(304, headers);
      return res.end();
    }
  }
  // gzip للردود الكبيرة لو العميل بيقبله (Android HttpURLConnection بيفكه لوحده)
  const accept = (res._req && res._req.headers['accept-encoding']) || '';
  if (body.length > 2048 && /\bgzip\b/.test(accept)) {
    headers['Content-Encoding'] = 'gzip';
    headers.Vary = 'Accept-Encoding';
    res.writeHead(code, headers);
    return res.end(zlib.gzipSync(body, { level: 6 }));
  }
  res.writeHead(code, headers);
  res.end(body);
}
const etagOf = str => '"' + crypto.createHash('sha1').update(str).digest('hex') + '"';
const MAX_BODY = 6000000;
function readBody(req, res, maxBody) {
  const bodyLimit = maxBody > 0 ? maxBody : MAX_BODY;
  return new Promise((resolve) => {
    let data = '';
    let settled = false;
    let tooLarge = false;
    const done = (value) => { if (!settled) { settled = true; resolve(value); } };
    // تجاوز الحد: نرد 413 ونحل الوعد فورًا (مش ندمّر السوكت ونعلّق
    // المعالج)، ونكمّل تصريف باقي الجسم ورميه عشان الرد يوصل سليم
    // والاتصال ما يتلخبطش ببايتات متبقية.
    const rejectTooLarge = () => {
      if (tooLarge) return;
      tooLarge = true;
      data = '';
      if (res && !res.headersSent)
        send(res, 413, { error: 'حجم الطلب كبير أوي' });
      done({ __invalidBody: true, __tooLarge: true });
    };
    let drained = 0;
    req.on('data', c => {
      if (tooLarge) {
        // تصريف ورمي بسقف: جسم ضخم منتهي يعدي والرد يوصل، وتيار
        // لا نهائي يتقطع بدل ما يمسك الاتصال للأبد
        drained += c.length;
        if (drained > bodyLimit * 4) req.destroy();
        return;
      }
      data += c;
      if (data.length > bodyLimit) rejectTooLarge();
    });
    req.on('end', () => {
      if (tooLarge) return;
      if (!data.trim()) return done({});
      try {
        const parsed = JSON.parse(data);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)
            || !bodyTypesValid(parsed)) {
          if (res && !res.headersSent)
            send(res, 400, { error: 'بيانات الطلب غير صحيحة' });
          return done({ __invalidBody: true });
        }
        done(parsed);
      } catch (e) {
        if (res && !res.headersSent) send(res, 400, { error: 'بيانات الطلب غير صحيحة' });
        done({ __invalidBody: true });
      }
    });
    req.on('error', () => done({ __invalidBody: true }));
    req.on('aborted', () => done({ __invalidBody: true }));
    req.on('close', () => done({ __invalidBody: true }));
    // طول معلن أكبر من الحد: ارفض من الأول من غير ما نجمع الجسم
    const declared = Number(req.headers['content-length']);
    if (declared > bodyLimit) rejectTooLarge();
  });
}
const STRING_FIELDS = ['phone','name','about','photo','device','password','currentPassword',
  'newPassword','username','typingTo','groupId','channelId','communityId','body','media',
  'kind','text','audience','id','clientId','toPhone','emoji','action','peerPhone','newPhone',
  'description','sessionId','fcmToken','callId','sdp','candidate','pin','inviteCode',
  'email','code','deviceId','roomId','toPhone','type'];
const BOOL_FIELDS = ['blocked','follow','forwarded','viewOnce','allExceptCurrent','secretVoice','video','adminsOnly','resetInvite'];
const ARRAY_FIELDS = ['members','groupIds','exceptPhones','phones','mentions',
  'items','favorites','deletedIds','inviteePhones','oneTimePreKeys'];
const NUMBER_FIELDS = ['disappearSec','optionIndex','registrationId','cursor','limit'];
function bodyTypesValid(b) {
  if (!b || b.__invalidBody) return false;
  for (const f of STRING_FIELDS)
    if (b[f] !== undefined && b[f] !== null && typeof b[f] !== 'string') return false;
  for (const f of BOOL_FIELDS)
    if (b[f] !== undefined && typeof b[f] !== 'boolean') return false;
  for (const f of ARRAY_FIELDS)
    if (b[f] !== undefined && !Array.isArray(b[f])) return false;
  for (const f of NUMBER_FIELDS)
    if (b[f] !== undefined && b[f] !== null && typeof b[f] !== 'number') return false;
  if (b.privacy !== undefined && (!b.privacy || typeof b.privacy !== 'object'
      || Array.isArray(b.privacy))) return false;
  if (b.notif !== undefined && (!b.notif || typeof b.notif !== 'object'
      || Array.isArray(b.notif))) return false;
  if (b.replyTo !== undefined && b.replyTo !== null
      && (typeof b.replyTo !== 'object' || Array.isArray(b.replyTo))) return false;
  for (const f of ['identityKey','signingKey','signedPreKey','payload'])
    if (b[f] !== undefined && b[f] !== null
        && (typeof b[f] !== 'object' || Array.isArray(b[f]))) return false;
  return true;
}
const TOKEN_TTL = 90 * 24 * 60 * 60 * 1000;
// التوكن الخام بيظهر للعميل مرة واحدة؛ اللي بيتخزن مفتاحه SHA-256 بس
function tokenKey(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}
function authUser(req) {
  const token = (req.headers['authorization'] || '').replace(/^Bearer\s+/i, '');
  if (!token) return null;
  const entry = db.tokens[tokenKey(token)];
  if (!entry) return null;
  const phone = typeof entry === 'string' ? entry : entry.phone;
  if (!phone || !db.users[phone]) return null;
  if (typeof entry === 'object' && entry.expiresAt && entry.expiresAt < Date.now()) {
    delete db.tokens[tokenKey(token)]; save();
    return null;
  }
  if (typeof entry === 'object') {
    if (!entry.lastSeenAt || Date.now() - entry.lastSeenAt > 60000) {
      entry.lastSeenAt = Date.now(); save();
    }
  }
  // تجديد منزلق: التوكن النشط ما يموتش فجأة
  if (typeof entry === 'object' && entry.expiresAt
      && entry.expiresAt - Date.now() < 30 * 24 * 60 * 60 * 1000) {
    entry.expiresAt = Date.now() + TOKEN_TTL;
  }
  return db.users[phone];
}
function bearerToken(req) {
  return (req.headers['authorization'] || '').replace(/^Bearer\s+/i, '');
}
function sessionIdOf(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex').slice(0, 24);
}
function issueToken(phone, device) {
  const token = crypto.randomBytes(32).toString('hex');
  db.tokens[tokenKey(token)] = { phone, device: String(device || '').slice(0, 80),
    createdAt: Date.now(), lastSeenAt: Date.now(), expiresAt: Date.now() + TOKEN_TTL };
  return token;
}
// WebSocket (v1.1.0): إشعار مزامنة فوري للمقصودين بس، من غير محتوى.
// المصادقة بتوكن في أول رسالة (مش URL). الاستطلاع وFCM لسه شغالين
// كاحتياطي؛ القناة دي بتخلي التطبيق يزامن فورًا وهو مفتوح.
const wsHub = createWsHub({
  authenticate: (token) => {
    const entry = db.tokens[tokenKey(token)];
    if (!entry) return null;
    const phone = typeof entry === 'string' ? entry : entry.phone;
    if (!phone || !db.users[phone] || db.users[phone].adminBlocked) return null;
    if (typeof entry === 'object' && entry.expiresAt && entry.expiresAt < Date.now())
      return null;
    return phone;
  },
  log: (e) => logEvent(e, {}),
});
function wsNotify(phones, reason) {
  try { wsHub.notify(phones, reason); } catch (e) {}
}
function wsNotifyMsgPeers(msg, reason, exceptPhone) {
  let phones;
  if (msg.groupId && db.groups[msg.groupId]) phones = db.groups[msg.groupId].members;
  else phones = [msg.from, msg.to];
  wsNotify(phones.filter(ph => ph && ph !== exceptPhone), reason || 'message');
}

function sessionsOf(phone, currentToken) {
  const out = [];
  for (const tok of Object.keys(db.tokens)) {
    const e = db.tokens[tok];
    const ph = typeof e === 'string' ? e : e.phone;
    if (ph !== phone) continue;
    if (typeof e === 'object' && e.expiresAt && e.expiresAt < Date.now()) continue;
    out.push({ id: sessionIdOf(tok),
      device: (typeof e === 'object' && e.device) || 'جهاز غير معروف',
      createdAt: (typeof e === 'object' && e.createdAt) || 0,
      lastSeen: (typeof e === 'object' && (e.lastSeenAt || e.createdAt)) || 0,
      expiresAt: (typeof e === 'object' && e.expiresAt) || 0,
      current: tok === tokenKey(currentToken || '') });
  }
  out.sort((x, y) => (y.current - x.current) || (y.lastSeen - x.lastSeen));
  return out;
}
function revokeTokens(phone, exceptToken, reason) {
  let revoked = 0;
  const revokedEntries = [];
  for (const tok of Object.keys(db.tokens)) {
    const e = db.tokens[tok];
    const ph = typeof e === 'string' ? e : e.phone;
    if (ph === phone && tok !== (exceptToken ? tokenKey(exceptToken) : '')) {
      delete db.tokens[tok]; revoked++;
      if (e && typeof e === 'object') revokedEntries.push(e);
    }
  }
  removeE2eeDevicesForRevoked(phone, revokedEntries);
  if (revoked > 0)
    logEvent('session_revoked', { count: revoked, scope: reason || 'bulk' });
  return revoked;
}

// ---------- ربط جهاز بـQR (الأجهزة المرتبطة) ----------
// الجهاز الجديد (مش مسجل) بيطلب رمز ربط قصير العمر ويعرضه QR،
// والجهاز المسجل بيمسحه ويوافق، فالسيرفر يصدر جلسة للجهاز الجديد.
// الرموز في الذاكرة بس (إعادة تشغيل السيرفر بتلغي ربط لسه ما كملش)،
// وبيتخزن هاش السر بس؛ التوكن بيطلع مرة واحدة في أول poll بعد الموافقة.
const PAIR_TTL_MS = 3 * 60 * 1000;
const pairings = new Map(); // id -> {secretHash, device, expiresAt, token, phone, name}
function pairHash(secret) {
  return crypto.createHash('sha256').update(String(secret)).digest('hex');
}
function pairGet(id, secret) {
  const rec = pairings.get(String(id || ''));
  if (!rec) return null;
  if (rec.expiresAt < Date.now()) { pairings.delete(String(id)); return null; }
  const given = Buffer.from(pairHash(secret || ''), 'hex');
  const want = Buffer.from(rec.secretHash, 'hex');
  if (given.length !== want.length || !crypto.timingSafeEqual(given, want))
    return null;
  return rec;
}
function pairCleanup() {
  const now = Date.now();
  for (const [id, rec] of pairings) if (rec.expiresAt < now) pairings.delete(id);
}

// scrypt بملح عشوائي ١٦ بايت لكل حساب. N=32768 للهاشات الجديدة
// (الهاشات القديمة N=16384 بتتتحقق بمعاملاتها المخزنة زي ما هي).
const SCRYPT_N = 32768;
const PASSWORD_MIN = 8;
const PASSWORD_MAX = 256;
function validNewPassword(password) {
  return typeof password === 'string'
    && password.length >= PASSWORD_MIN && password.length <= PASSWORD_MAX;
}
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64,
    { N: SCRYPT_N, r: 8, p: 1, maxmem: 128 * 1024 * 1024 }).toString('hex');
  return 'scrypt$' + SCRYPT_N + '$8$1$' + salt + '$' + hash;
}
function verifyPassword(password, stored) {
  try {
    if (typeof password !== 'string' || password.length > PASSWORD_MAX) return false;
    const parts = String(stored || '').split('$');
    if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
    const N = parseInt(parts[1], 10), r = parseInt(parts[2], 10),
      pp = parseInt(parts[3], 10);
    // حدود صارمة للمعاملات المخزنة: بيانات تالفة/متلاعب فيها ما تتحولش
    // لاستهلاك ذاكرة أو معالج مفتوح
    if (!Number.isInteger(N) || N < 1024 || N > 1048576 || (N & (N - 1)) !== 0
        || !Number.isInteger(r) || r < 1 || r > 32
        || !Number.isInteger(pp) || pp < 1 || pp > 16) return false;
    if (!/^[0-9a-f]{16,128}$/i.test(parts[4])
        || !/^[0-9a-f]{64,256}$/i.test(parts[5])) return false;
    const expected = Buffer.from(parts[5], 'hex');
    const hash = crypto.scryptSync(password, parts[4], expected.length,
      { N, r, p: pp, maxmem: Math.max(64 * 1024 * 1024, 256 * N * r) });
    return hash.length === expected.length && crypto.timingSafeEqual(hash, expected);
  } catch (e) { return false; }
}

// ---------- الإيميل واسترجاع كلمة السر ----------
// الإيميل إجباري للحسابات الجديدة وفريد بين الحسابات (الاسترجاع
// بالإيميل لوحده، فإيميل واحد لحسابين يخلي الكود ملتبس). الإيميل
// خاص بصاحب الحساب: ما بيطلعش في pubUser ولا لقوائم الإدارة.
function normEmail(email) {
  return String(email || '').trim().toLowerCase();
}
function validEmail(email) {
  return typeof email === 'string' && email.length >= 5 && email.length <= 254
    && /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/.test(email);
}
function emailOwner(email) {
  return Object.values(db.users).find(u => u.email && u.email === email) || null;
}
function maskEmail(email) {
  const at = String(email || '').indexOf('@');
  if (at < 1) return '';
  const name = email.slice(0, at);
  return (name.length <= 2 ? name[0] + '…' : name.slice(0, 2) + '…')
    + email.slice(at);
}
// كود الاسترجاع: ٦ أرقام، صالح ١٠ دقايق، ٥ محاولات بس، وبيتخزن
// هاش بملح عشوائي (مش الكود نفسه) فتسريب قاعدة البيانات ما يديش
// أكواد جاهزة. طلب كود جديد بيلغي اللي قبله.
const RESET_CODE_TTL_MS = 10 * 60 * 1000;
const RESET_MAX_ATTEMPTS = 5;
function resetCodeHash(phone, salt, code) {
  return crypto.createHash('sha256')
    .update(salt + '|' + phone + '|' + String(code)).digest('hex');
}
function prunePasswordResets() {
  const now = Date.now();
  for (const ph of Object.keys(db.passwordResets || {}))
    if (!db.passwordResets[ph] || db.passwordResets[ph].expiresAt < now)
      delete db.passwordResets[ph];
}
const loginAttempts = new Map();
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
function loginLocked(key) {
  const a = loginAttempts.get(key);
  return !!(a && a.lockUntil > Date.now());
}
function loginFailed(key, limit) {
  const now = Date.now();
  // تنضيف دوري عشان الخريطة ما تكبرش بلا حد بمفاتيح مهاجم بيبدّلها
  if (loginAttempts.size > 5000) {
    for (const [k, v] of loginAttempts)
      if (now - v.firstAt > LOGIN_WINDOW_MS && v.lockUntil < now)
        loginAttempts.delete(k);
  }
  let a = loginAttempts.get(key);
  if (!a || now - a.firstAt > LOGIN_WINDOW_MS) a = { count: 0, firstAt: now, lockUntil: 0 };
  a.count++;
  if (a.count >= (limit || 5)) a.lockUntil = now + LOGIN_WINDOW_MS;
  loginAttempts.set(key, a);
}
function loginSucceeded(key) {
  loginAttempts.delete(key);
  // نجاح صاحب الرقم بيصفّر تبطيء الرقم كمان (المفتاح phone|رقم)
  const phone = String(key).split('|')[0];
  if (phone && phone !== 'admin') loginAttempts.delete('phone|' + phone);
}
// عنوان العميل لمفاتيح حد المحاولات: خلف بروكسي (Railway) عنوان
// السوكت هو البروكسي نفسه، فكل الناس بتتشارك مفتاح واحد وقفل واحد
// يقفل الكل. Railway edge بيكتب X-Real-IP بنفسه وبيستبدل أي نسخة
// العميل بعتها (مش بيضيف عليها)، فهو الهيدر الموثوق لعنوان العميل
// على المنصة دي، وX-Forwarded-For ما بنعتمدش عليه خالص: أول قيمة
// فيه ممكن تكون مزورة في أي نشر البروكسي فيه بيضيف ومش بيستبدل.
// من غير X-Real-IP صالح (تشغيل محلي/مباشر) بنرجع لعنوان السوكت.
// ملحوظة: الثقة دي على أساس النشر خلف Railway edge؛ لو اتنقل
// السيرفر لمنصة تانية لازم يتراجع الهيدر الموثوق عندها الأول.
function clientIp(req) {
  const real = req.headers['x-real-ip'];
  if (real) {
    const ip = String(real).trim();
    if (ip && ip.length <= 45 && net.isIP(ip)) return ip;
  }
  return req.socket.remoteAddress || '';
}
// حدود مع بعض: ٥ فشل لنفس الرقم من نفس العنوان، و٥٠ فشل من نفس
// العنوان على أي أرقام (حشو بيانات دخول)، وتبطيء لكل رقم بغض
// النظر عن العنوان: ٢٠ فشل على نفس الرقم من أي عناوين (هجوم
// موزع بيبدّل العنوان كل مرة) يقفل المحاولات على الرقم ١٥ دقيقة.
// العتبة العالية مقصودة: القفل على الرقم لوحده بيدي أي حد يعرف
// الرقم قدرة يقفل دخول صاحبه، فما بيحصلش إلا بعد فشل كتير فعلًا.
const ipAttemptKey = req => 'ip|' + clientIp(req);
const phoneAttemptKey = attemptKey =>
  'phone|' + String(attemptKey).split('|')[0];
function recordLoginFailure(req, attemptKey) {
  loginFailed(attemptKey, 5);
  loginFailed(ipAttemptKey(req), 50);
  loginFailed(phoneAttemptKey(attemptKey), 20);
}
function loginLockActive(req, attemptKey) {
  return loginLocked(attemptKey) || loginLocked(ipAttemptKey(req))
    || loginLocked(phoneAttemptKey(attemptKey));
}
// ميزانية بحث بالساعة لكل حساب: منع حصاد الأرقام المسجلة وأسمائها
// بطلبات lookup/username/users متكررة، من غير ما نعطّل مزامنة جهات
// اتصال حقيقية (التطبيق بيبعت دفعات ٢٠٠ ولحد ٥٠٠٠ جهة).
// حدود معدل بالساعة (قابلة للضبط من البيئة): حسابات جديدة لكل عنوان
// (منع زرع حسابات بالجملة؛ تسجيل دخول حساب موجود مش محسوب لأن
// /api/register بيستخدم للدخول كمان)، وطلبات ICE لكل حساب (حماية
// حصة مزود TURN؛ التطبيق بيطلبها مع بداية كل مكالمة/إعادة تفاوض).
const REGISTER_RATE_LIMIT_PER_HOUR =
  parseInt(process.env.REGISTER_RATE_LIMIT_PER_HOUR, 10) > 0
    ? parseInt(process.env.REGISTER_RATE_LIMIT_PER_HOUR, 10) : 30;
const ICE_RATE_LIMIT_PER_HOUR =
  parseInt(process.env.ICE_RATE_LIMIT_PER_HOUR, 10) > 0
    ? parseInt(process.env.ICE_RATE_LIMIT_PER_HOUR, 10) : 60;
const lookupBudgets = new Map();
function budgetExceeded(key, amount, limit) {
  const now = Date.now();
  if (lookupBudgets.size > 5000) {
    for (const [k, v] of lookupBudgets)
      if (now - v.windowStart > 60 * 60 * 1000) lookupBudgets.delete(k);
  }
  let b = lookupBudgets.get(key);
  if (!b || now - b.windowStart > 60 * 60 * 1000)
    b = { count: 0, windowStart: now };
  b.count += amount;
  lookupBudgets.set(key, b);
  return b.count > limit;
}
// فهرس علاقات في الذاكرة: canSee/canSeeStatus كانوا بيلفوا على
// كل الرسايل مع كل مزامنة/حالة، وده بيبطأ كل ما الرسايل تكتر.
// الفهرس بيتبني مرة واحدة عند أول احتياج، وكل رسالة جديدة بتتضاف
// له فورًا (indexMessage)، والتغييرات النادرة اللي بتغيّر العلاقات
// من غير رسالة جديدة (عضوية مجموعة، مزامنة جهات، حذف/تغيير رقم،
// انتهاء رسايل مختفية، حذف مجموعة) بتلغيه فيتعاد بناؤه مرة واحدة
// عند أول احتياج بعدها. الفهرس مش بيتحفظ في قاعدة البيانات.
let relIndex = null;
function relAdd(map, key, value) {
  if (!key || !value || key === value) return;
  let set = map.get(key);
  if (!set) { set = new Set(); map.set(key, set); }
  set.add(value);
}
function relIndexMessage(idx, m) {
  if (!m || !m.from) return;
  if (m.to) {
    relAdd(idx.directOut, m.from, m.to);
    relAdd(idx.relatedDirect, m.from, m.to);
    relAdd(idx.relatedDirect, m.to, m.from);
  }
  if (m.groupId) relAdd(idx.spokeGroups, m.from, m.groupId);
}
function buildRelIndex() {
  const idx = { directOut: new Map(), relatedDirect: new Map(),
    spokeGroups: new Map(), groupMembers: new Map(),
    userGroups: new Map(), synced: new Map() };
  for (const m of db.messages) relIndexMessage(idx, m);
  for (const g of Object.values(db.groups)) {
    const members = new Set(g.members || []);
    idx.groupMembers.set(g.id, members);
    for (const ph of members) relAdd(idx.userGroups, ph, g.id);
  }
  for (const u of Object.values(db.users))
    if (Array.isArray(u.syncedContacts))
      idx.synced.set(u.phone, new Set(u.syncedContacts));
  return idx;
}
function rel() {
  if (!relIndex) relIndex = buildRelIndex();
  return relIndex;
}
function invalidateRelIndex() { relIndex = null; }
function indexMessage(m) { if (relIndex) relIndexMessage(relIndex, m); }
function relatedPhones(phone) {
  const idx = rel();
  const set = new Set(idx.relatedDirect.get(phone) || []);
  for (const gid of idx.userGroups.get(phone) || []) {
    const members = idx.groupMembers.get(gid);
    if (members) for (const ph of members) set.add(ph);
  }
  set.delete(phone);
  return set;
}
function directPhones(phone) {
  // «جهات اتصالي» لخصوصية الحالة (السيرفر ما يعرفش جهات اتصال
  // الموبايل): اللي صاحب البيانات نفسه بعت لهم رسالة مباشرة بس.
  // اللي بعت له هو ما بيتحسبش — وإلا أي غريب يبعت رسالة واحدة
  // يبقى «جهة اتصال» ويشوف حالة جهات الاتصال. وعضوية مجموعة
  // مشتركة ما بتتحسبش هنا خالص: أي حد يقدر يضيف صاحب البيانات
  // لمجموعة من غير ما صاحب البيانات يختار يكلمه.
  return new Set(rel().directOut.get(phone) || []);
}
function hasDirect(fromPhone, toPhone) {
  const set = rel().directOut.get(fromPhone);
  return !!(set && set.has(toPhone));
}
function authorReachedViewer(authorPhone, viewerPhone) {
  // علاقة تسمح برؤية حالة «الكل/الكل ما عدا»: صاحب الحالة نفسه
  // تواصل مع المشاهد — رسالة مباشرة منه له، أو رسالة منه في
  // مجموعة المشاهد عضو فيها (اتكلم وهو عارف إن المشاهد موجود).
  // مجرد إن المشاهد بعت لصاحب الحالة، أو ضافه لمجموعة، ما
  // بيفتحش الحالة: دي مبادرة من المشاهد مش من صاحب البيانات.
  const idx = rel();
  const direct = idx.directOut.get(authorPhone);
  if (direct && direct.has(viewerPhone)) return true;
  for (const gid of idx.spokeGroups.get(authorPhone) || []) {
    const members = idx.groupMembers.get(gid);
    if (members && members.has(viewerPhone)) return true;
  }
  return false;
}
function syncedContact(ownerPhone, otherPhone) {
  const set = rel().synced.get(ownerPhone);
  return !!(set && set.has(otherPhone));
}
function mutualSyncedContact(a, b) {
  // محفوظين عند بعض: الطرفين وافقوا صراحة على مزامنة جهات
  // الاتصال وكل واحد فيهم حافظ التاني. دي العلاقة اللي بتفتح
  // حالة «الكل» حتى لو لسه ما اتكلموش (زي واتساب).
  return syncedContact(a, b) && syncedContact(b, a);
}

// فيديو الحالة لازم يكون MP4 حقيقي وخفيف: base64 قانونية، حاوية
// ftyp بعلامة معروفة، ومدة mvhd لحد ٣١ ثانية. كده ملف تالف أو
// صيغة غريبة أو فيديو طويل ما يدخلش أصلًا ويعلّق موبايل اللي يشوفه.
function mp4DurationSec(buf) {
  const scan = (start, end, depth) => {
    let off = start;
    while (off + 8 <= end) {
      let size = buf.readUInt32BE(off);
      const type = buf.toString('latin1', off + 4, off + 8);
      let header = 8;
      if (size === 1) {
        if (off + 16 > end) return null;
        const big = buf.readBigUInt64BE(off + 8);
        if (big > BigInt(Number.MAX_SAFE_INTEGER)) return null;
        size = Number(big); header = 16;
      } else if (size === 0) {
        size = end - off;
      }
      if (size < header || off + size > end) return null;
      const body = off + header;
      const boxEnd = off + size;
      if (type === 'mvhd') {
        if (body + 4 > boxEnd) return null;
        const version = buf[body];
        let timescale, duration;
        if (version === 1) {
          if (body + 32 > boxEnd) return null;
          timescale = buf.readUInt32BE(body + 20);
          const bigDur = buf.readBigUInt64BE(body + 24);
          if (bigDur > BigInt(Number.MAX_SAFE_INTEGER)) return null;
          duration = Number(bigDur);
        } else if (version === 0) {
          if (body + 20 > boxEnd) return null;
          timescale = buf.readUInt32BE(body + 12);
          duration = buf.readUInt32BE(body + 16);
        } else return null;
        if (!timescale || !duration) return null;
        return duration / timescale;
      }
      if (depth < 4 && ['moov', 'trak', 'mdia', 'minf', 'stbl']
          .includes(type)) {
        const found = scan(body, boxEnd, depth + 1);
        if (found != null) return found;
      }
      off += size;
    }
    return null;
  };
  try { return scan(0, buf.length, 0); } catch (e) { return null; }
}
function statusVideoCheck(media) {
  if (typeof media !== 'string' || !media
      || media.length > MAX_MEDIA || media.length % 4 !== 0
      || !/^[A-Za-z0-9+/]+={0,2}$/.test(media))
    return { ok: false, code: 400,
      error: 'فيديو الحالة تالف أو صيغته مش مدعومة' };
  const buf = Buffer.from(media, 'base64');
  if (!buf.length || buf.toString('base64') !== media)
    return { ok: false, code: 400,
      error: 'فيديو الحالة تالف أو صيغته مش مدعومة' };
  if (buf.length > MAX_STATUS_VIDEO_BYTES)
    return { ok: false, code: 413,
      error: 'فيديو الحالة كبير أوي (الحد حوالي ٢MB بعد الضغط)' };
  if (buf.length < 16 || buf.toString('latin1', 4, 8) !== 'ftyp')
    return { ok: false, code: 400,
      error: 'فيديو الحالة لازم يكون MP4' };
  const ftypSize = buf.readUInt32BE(0);
  if (ftypSize < 16 || ftypSize > buf.length)
    return { ok: false, code: 400,
      error: 'فيديو الحالة تالف أو صيغته مش مدعومة' };
  const brands = [];
  for (let off = 8; off + 4 <= ftypSize; off += 4)
    brands.push(buf.toString('latin1', off, off + 4));
  const known = ['isom', 'iso2', 'iso3', 'iso4', 'iso5', 'iso6',
    'avc1', 'mp41', 'mp42', 'M4V ', 'M4VH', 'dash', 'iso8', 'iso9'];
  if (!brands.some(b => known.includes(b)))
    return { ok: false, code: 400,
      error: 'صيغة فيديو الحالة مش مدعومة، اختار MP4' };
  const dur = mp4DurationSec(buf);
  if (dur == null || !(dur > 0))
    return { ok: false, code: 400,
      error: 'فيديو الحالة تالف أو صيغته مش مدعومة' };
  if (dur > MAX_STATUS_VIDEO_SEC)
    return { ok: false, code: 400,
      error: 'حالة الفيديو لحد ٣٠ ثانية، قصّها الأول' };
  return { ok: true, bytes: buf, durationSec: dur };
}

// ---------- حالات: منشن/ريبوست/صوت/تفاعلات/مشاهدات بأوقات ----------
// المشاهدات القديمة كانت أرقام بس ["01..."] وبقت [{phone,ts}]؛
// التطبيع بيحوّل القديم (ts=0 يعني وقت المشاهدة مش معروف) وبيشيل
// التكرار. التفاعلات [{phone,emoji}] (ولو جت خريطة قديمة بتتحول).
function normalizeStatus(st) {
  let changed = false;
  const set = (k, v) => { if (JSON.stringify(st[k]) !== JSON.stringify(v)) { st[k] = v; changed = true; } };
  set('audience', ['all', 'contacts', 'except', 'only', 'none'].includes(st.audience) ? st.audience : 'all');
  set('exceptPhones', Array.isArray(st.exceptPhones) ? st.exceptPhones.filter(Boolean) : []);
  set('mentions', Array.isArray(st.mentions)
    ? [...new Set(st.mentions.filter(Boolean))].slice(0, MAX_STATUS_MENTIONS) : []);
  set('audio', typeof st.audio === 'string' ? st.audio : '');
  set('thumb', (typeof st.thumb === 'string' && st.thumb.length <= MAX_STATUS_THUMB) ? st.thumb : '');
  const viewers = [];
  for (const v of (Array.isArray(st.viewers) ? st.viewers : [])) {
    const phone = typeof v === 'string' ? v : (v && v.phone);
    if (!phone || phone === st.phone) continue;
    const ts = (v && typeof v === 'object' && Number(v.ts) > 0) ? Number(v.ts) : 0;
    const ex = viewers.find(x => x.phone === phone);
    if (ex) { if (!ex.ts && ts) ex.ts = ts; } else viewers.push({ phone, ts });
  }
  set('viewers', viewers);
  const reactions = [];
  const rawReactions = Array.isArray(st.reactions) ? st.reactions
    : (st.reactions && typeof st.reactions === 'object'
        ? Object.entries(st.reactions).map(([phone, emoji]) => ({ phone, emoji })) : []);
  for (const r of rawReactions) {
    if (!r || !r.phone || !r.emoji) continue;
    const ex = reactions.find(x => x.phone === r.phone);
    if (ex) ex.emoji = String(r.emoji); else reactions.push({ phone: r.phone, emoji: String(r.emoji) });
  }
  set('reactions', reactions);
  const rp = st.repostOf;
  set('repostOf', (rp && typeof rp === 'object' && rp.phone)
    ? { phone: String(rp.phone), name: String(rp.name || rp.phone).slice(0, 60) } : null);
  return changed;
}
// شكل الحالة اللي بيطلع للعميل. nomedia=1: من غير media/audio
// (المصغرة والأحجام بس، والميديا بتتحمل من /api/status/media)،
// وviewers بأوقاتها للمالك بس. من غير nomedia (عميل قديم) الشكل
// زي ما كان: media كاملة وviewers أرقام بس.
function pubStatus(st, viewerPhone, nomedia) {
  normalizeStatus(st);
  const mine = st.phone === viewerPhone;
  const my = st.reactions.find(r => r.phone === viewerPhone);
  return { id: st.id, phone: st.phone,
    name: db.users[st.phone] ? db.users[st.phone].name : st.phone,
    kind: st.kind, text: st.text || '', bg: st.bg || '', font: st.font || 'sans',
    media: nomedia ? '' : (st.media || ''),
    audio: nomedia ? '' : (st.audio || ''),
    thumb: st.thumb || '',
    mediaBytes: (st.media || '').length, audioBytes: (st.audio || '').length,
    ts: st.ts, audience: st.audience || 'all',
    exceptPhones: mine ? (st.exceptPhones || []) : [],
    mentions: st.mentions || [], repostOf: st.repostOf || null,
    reactions: st.reactions || [], myReaction: my ? my.emoji : '',
    viewers: !mine ? [] : (nomedia ? st.viewers : st.viewers.map(v => v.phone)) };
}
// إشعار حالة (منشن/تفاعل) بنمط إشعارات الرسائل: WS فوري دايمًا،
// وFCM بيحترم الحظر وإيقاف الإشعارات وإخفاء المعاينة. المنشن
// بيصحي رغم عدم الإزعاج زي منشن المجموعات؛ التفاعل لا.
function notifyStatusEvent(targetPhone, senderPhone, data, opts) {
  wsNotify([targetPhone], 'status');
  if (!fcm.enabled) return 'skip';
  const u = db.users[targetPhone];
  if (!u || u.adminBlocked || targetPhone === senderPhone) return 'skip';
  if (isBlockedBy(targetPhone, senderPhone)) return 'skip';
  const np = u.notifPrefs || {};
  if (np.enabled === false) return 'skip';
  if (!(opts && opts.bypassDnd) && np.dnd) return 'skip';
  // to = رقم الحساب المستلم: نفس الجهاز ممكن يكون عليه حسابين بنفس
  // توكن FCM، والتطبيق بيستخدم to عشان يعرف الإشعار لأي حساب.
  const payload = Object.assign({}, data, { to: targetPhone });
  if (np.hidePreview) { payload.title = 'بلس شات'; payload.body = 'عندك إشعار جديد'; }
  let attempted = 0;
  const seen = new Set();
  for (const tok of Object.keys(db.tokens)) {
    const e = db.tokens[tok];
    if (!e || typeof e !== 'object' || e.phone !== targetPhone || !e.fcmToken) continue;
    if (e.expiresAt && e.expiresAt < Date.now()) continue;
    if (seen.has(e.fcmToken)) continue;
    seen.add(e.fcmToken);
    attempted++;
    const fcmToken = e.fcmToken;
    fcm.send(fcmToken, payload).then(r => {
      if (r && r.dead) {
        let changed = false;
        for (const t2 of Object.keys(db.tokens)) {
          const e2 = db.tokens[t2];
          if (e2 && typeof e2 === 'object' && e2.fcmToken === fcmToken) {
            delete e2.fcmToken; changed = true;
          }
        }
        if (changed) save();
      }
    }).catch(() => logEvent('push_failed', { kind: 'status' }));
  }
  return attempted > 0 ? 'ok' : 'skip';
}

// إشعار «بقى متصل» (v1.5.7): السيرفر هو اللي بيحسم، مش الواجهة.
// الشروط كلها لازم تتحقق: المستلم مفعّلها عامًا لجهات علاقته أو
// مفعّلها للشخص ده بالذات، والشخص مش مخفي ظهوره ولا مجمّد آخر
// ظهور ولا قافل إشعار إنه أونلاين، وآخر ظهوره مسموح للمستلم،
// ومفيش حظر في أي اتجاه، والمحادثة مش مكتومة عند المستلم.
// الفجوة والتهدئة قابلين للضبط من البيئة (الاختبارات بتقصّرهم).
const ONLINE_GAP_MS = parseInt(process.env.PLUSCHAT_ONLINE_GAP_MS || '', 10) || 3 * 60 * 1000;
const ONLINE_THROTTLE_MS = parseInt(process.env.PLUSCHAT_ONLINE_THROTTLE_MS || '', 10) || 30 * 60 * 1000;
function onlineNotifyEligible(recipient, sender) {
  if (!recipient || !sender || recipient.phone === sender.phone) return false;
  if (recipient.adminBlocked || sender.adminBlocked) return false;
  if (sender.phone === 'pluschat') return false;
  const sp = sender.privacy || {};
  if (sp.hideOnline || sp.freezeLastSeen || sp.hideOnlineNotify) return false;
  if (isBlockedBy(recipient.phone, sender.phone)
      || isBlockedBy(sender.phone, recipient.phone)) return false;
  if (!canSee(recipient, sender, 'lastSeen')) return false;
  const np = recipient.notifPrefs || {};
  if (np.enabled === false || np.dnd) return false;
  if (Array.isArray(np.muted) && np.muted.includes(sender.phone)) return false;
  const perContact = Array.isArray(np.onlineContacts)
    && np.onlineContacts.includes(sender.phone);
  if (perContact) return true;
  return !!np.online && relatedPhones(recipient.phone).has(sender.phone);
}
function notifyCameOnline(sender) {
  const now = Date.now();
  for (const recipient of Object.values(db.users)) {
    if (!onlineNotifyEligible(recipient, sender)) continue;
    const np = recipient.notifPrefs || (recipient.notifPrefs = {});
    if (!np.onlineNotifiedAt || typeof np.onlineNotifiedAt !== 'object')
      np.onlineNotifiedAt = {};
    // تنضيف خفيف: ما نخزنش تهدئة قديمة للأبد
    for (const k of Object.keys(np.onlineNotifiedAt))
      if (now - np.onlineNotifiedAt[k] > ONLINE_THROTTLE_MS * 4)
        delete np.onlineNotifiedAt[k];
    if (now - (np.onlineNotifiedAt[sender.phone] || 0) < ONLINE_THROTTLE_MS)
      continue;
    np.onlineNotifiedAt[sender.phone] = now;
    try {
      notifyStatusEvent(recipient.phone, sender.phone,
        { type: 'contact-online', from: sender.phone, name: sender.name,
          title: sender.name, body: 'متصل دلوقتي 🟢', ts: String(now) });
    } catch (e) { console.error('push notify error:', e && e.message); }
  }
  save();
}
// تحديث حضور المستخدم مع كشف الانتقال من غياب لاتصال. الخلفية
// وتجميد آخر ظهور ما بيحرّكوش lastSeen أصلًا (زي ما كان).
/** يوم القاهرة YYYY-MM-DD لإحصائيات الاستخدام المجمعة بس. */
function cairoDay(ts) {
  return new Intl.DateTimeFormat('en-CA', { year: 'numeric',
    month: '2-digit', day: '2-digit', timeZone: 'Africa/Cairo' })
    .format(new Date(ts));
}
function recordActiveDay(me) {
  const day = cairoDay(Date.now());
  me.activeDays = Array.isArray(me.activeDays) ? me.activeDays : [];
  if (!me.activeDays.includes(day)) {
    me.activeDays.push(day);
    if (me.activeDays.length > 400)
      me.activeDays = me.activeDays.slice(-400);
  }
}
function notePresence(me, inBackground) {
  if (inBackground || (me.privacy && me.privacy.freezeLastSeen)) return;
  const prev = me.lastSeen || 0;
  const now = Date.now();
  me.lastSeen = now;
  if (prev > 0 && now - prev >= ONLINE_GAP_MS) notifyCameOnline(me);
}
function canSeeStatus(viewerPhone, s) {
  if (s.phone === viewerPhone) return true;
  const author = db.users[s.phone];
  if (!author || author.adminBlocked) return false;
  if (isBlockedBy(s.phone, viewerPhone) || isBlockedBy(viewerPhone, s.phone)) return false;
  // خصوصية الحالة (v0.9.3): الكل / جهات اتصالي / الكل ما عدا / لا أحد
  if (s.audience === 'none') return false;
  // «مشاركة مع» (only): المختارين بس (exceptPhones هنا قائمة
  // المختارين)، والمنشن ما بيوسّعهاش.
  if (s.audience === 'only')
    return (s.exceptPhones || []).includes(viewerPhone);
  // استثناء صريح بيقفل الحالة حتى لو المشاهد مذكور فيها
  if ((s.exceptPhones || []).includes(viewerPhone)) return false;
  // المذكور في الحالة يشوفها حتى لو الجمهور «جهات اتصالي» أو
  // «الكل ما عدا» ولسه ما فيش علاقة تفتحها له (الحظر و«لا أحد»
  // والاستثناء الصريح اتفحصوا فوق وبيكسبوا المنشن)
  if ((s.mentions || []).includes(viewerPhone)) return true;
  if (s.audience === 'contacts')
    return hasDirect(s.phone, viewerPhone)
      || syncedContact(s.phone, viewerPhone);
  // «الكل/الكل ما عدا»: اللي صاحبها تواصل معاهم، أو المحفوظين
  // عند بعض بمزامنة جهات اتصال صريحة من الطرفين. الحظر و«لا أحد»
  // و«الكل ما عدا» فوق الكل (اتفحصوا فوق).
  return authorReachedViewer(s.phone, viewerPhone)
    || mutualSyncedContact(s.phone, viewerPhone);
}
// توحيد الرقم زي التطبيق بالظبط: أرقام عربية، +20 / 0020 / 20 -> 0...
// أسماء محجوزة للحساب الرسمي (بعد توحيد الحروف وشيل المسافات والرموز)
const looksOfficial = name => String(name || '').normalize('NFKD').toLowerCase()
  .replace(/[\p{M}\p{Cf}\u0640\s\p{P}\p{S}_]/gu, '')
  .match(/pluschat|بلسشات|بلاسشات/) !== null;

const OFFICIAL_NAME = 'فريق الدعم في بلس شات';
// بيعمل الحساب الرسمي لو مش موجود، عشان «اتصل بنا» يشتغل من غير ما يستنى أول إعلان
function ensureOfficial() {
  const now = Date.now();
  if (!db.users['pluschat']) {
    db.users['pluschat'] = { phone: 'pluschat', name: OFFICIAL_NAME,
      username: 'pluschat', verified: true,
      about: 'الحساب الرسمي لبلس شات', createdAt: now, lastSeen: now, blocked: [], photo: '' };
  } else {
    db.users['pluschat'].name = OFFICIAL_NAME;
    db.users['pluschat'].verified = true;
    db.users['pluschat'].username = 'pluschat';
  }
}

// الطرف التاني في رسالة خاصة مع الحساب الرسمي (أو فاضي)
const officialPeer = m => m.groupId || m.deletedForAll || (m.expiresAt && m.expiresAt < Date.now()) ? ''
  : m.to === 'pluschat' ? m.from : m.from === 'pluschat' ? m.to : '';

// صفحة صندوق الوارد للحساب الرسمي. المفتاح بيفضل في الذاكرة بس ومش بيتحفظ.
const ADMIN_PAGE = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>وارد فريق الدعم في بلس شات</title>
<style>body{font-family:sans-serif;margin:0;padding:12px;background:#f4f6f8;color:#111}
input,textarea,button{font:inherit;width:100%;box-sizing:border-box;padding:12px;margin:4px 0;border-radius:10px;border:1px solid #ccc}
button{background:#0b7a75;color:#fff;border:0}.c,.m{background:#fff;padding:10px;border-radius:10px;margin:6px 0;white-space:pre-wrap;word-break:break-word}
.me{background:#d8f3dc}small{color:#666;display:block}img{max-width:100%}</style></head><body>
<div id="login"><input id="key" type="password" placeholder="ADMIN_KEY"><button id="open">دخول</button></div>
<div id="list"></div>
<div id="pw" hidden><hr><b>نسيان كلمة السر</b><input id="pwph" inputmode="tel" placeholder="رقم صاحب الحساب"><button id="pwgo">اعمل كلمة سر مؤقتة</button><div id="pwout" class="c" hidden></div></div>
<div id="chat" hidden><button id="back">رجوع</button><div id="msgs"></div><textarea id="text" rows="3" placeholder="اكتب الرد"></textarea><button id="send">ابعت من الحساب الرسمي</button></div>
<script>
let key='',peer='';const $=i=>document.getElementById(i);
async function api(path,body){const r=await fetch('/api/admin/'+path,{method:body?'POST':'GET',headers:{'X-Admin-Key':key,'Content-Type':'application/json'},body:body&&JSON.stringify(body)});
const j=await r.json();if(!r.ok){alert(j.error);throw new Error(j.error)}return j}
function el(cls,text,sub){const d=document.createElement('div');d.className=cls;d.textContent=text;const s=document.createElement('small');s.textContent=sub;d.appendChild(s);return d}
async function inbox(){const j=await api('inbox');$('login').hidden=true;$('chat').hidden=true;$('list').hidden=false;$('pw').hidden=false;$('list').textContent='';
const r=document.createElement('button');r.textContent='تحديث';r.onclick=inbox;$('list').appendChild(r);
if(!j.conversations.length)$('list').appendChild(el('c','مفيش رسايل لسه',''));
for(const c of j.conversations){const d=el('c',c.name+(c.unread?' ('+c.unread+')':'')+'\\n'+c.last,c.phone);d.onclick=()=>thread(c.phone);$('list').appendChild(d)}}
async function thread(p){peer=p;const j=await api('thread',{phone:p});$('list').hidden=true;$('pw').hidden=true;$('chat').hidden=false;$('msgs').textContent='';
for(const m of j.messages){const d=el('m'+(m.mine?' me':''),m.kind==='text'?m.body:'['+m.kind+'] '+(m.body||''),new Date(m.ts).toLocaleString('ar-EG'));
if(m.kind==='image'&&m.media){const i=document.createElement('img');i.src=m.media.startsWith('data:')?m.media:'data:image/jpeg;base64,'+m.media;d.appendChild(i)}$('msgs').appendChild(d)}}
$('pwgo').onclick=async()=>{const ph=$('pwph').value.trim();if(!ph||!confirm('اتأكدت إن اللي بيطلب هو صاحب الرقم؟ هيتسجل خروجه من كل أجهزته.'))return;
const j=await api('reset-password',{phone:ph});$('pwout').hidden=false;$('pwout').textContent=j.name+' ('+j.phone+')\\nكلمة السر المؤقتة: '+j.password};
$('open').onclick=()=>{key=$('key').value.trim();inbox()};$('back').onclick=inbox;
$('send').onclick=async()=>{const t=$('text').value.trim();if(!t)return;$('send').disabled=true;try{await api('reply',{phone:peer,body:t});$('text').value='';await thread(peer)}finally{$('send').disabled=false}};
</script></body></html>`;

const normPhone = p => {
  let s = String(p || '').replace(/[\u0660-\u0669]/g, d => d.charCodeAt(0) - 0x660)
    .replace(/[\u06F0-\u06F9]/g, d => d.charCodeAt(0) - 0x6F0)
    .replace(/[\s\-()]/g, '');
  if (s.startsWith('+')) s = '00' + s.slice(1);
  s = s.replace(/[^0-9]/g, '');
  if (s.startsWith('0020') && s.length === 14) return '0' + s.slice(4);
  if (s.startsWith('20') && s.length === 12) return '0' + s.slice(2);
  if (s.startsWith('00')) return s.slice(2);
  return s;
};
// ترحيل أي أرقام قديمة اتسجلت بصيغة دولية للصيغة الموحدة
function migratePhones() {
  const map = {};
  for (const ph of Object.keys(db.users)) {
    const n = ph === 'pluschat' ? ph : normPhone(ph);
    if (n && n !== ph) map[ph] = n;
  }
  if (!Object.keys(map).length) return;
  const cv = ph => map[ph] || ph;
  const users = {};
  for (const [ph, u] of Object.entries(db.users)) {
    u.phone = cv(ph);
    u.blocked = (u.blocked || []).map(cv);
    if (u.notifPrefs) for (const k of ['onlineContacts', 'statusContacts', 'muted'])
      if (Array.isArray(u.notifPrefs[k]))
        u.notifPrefs[k] = u.notifPrefs[k].map(x => x.startsWith('g:') ? x : cv(x));
    if (Array.isArray(u.syncedContacts)) u.syncedContacts = u.syncedContacts.map(cv);
    users[u.phone] = u;
  }
  db.users = users;
  for (const tok of Object.keys(db.tokens)) {
    const e = db.tokens[tok];
    if (typeof e === 'string') db.tokens[tok] = cv(e); else if (e) e.phone = cv(e.phone);
  }
  for (const m of db.messages) { m.from = cv(m.from); if (m.to) m.to = cv(m.to);
    m.deliveredBy = (m.deliveredBy || []).map(cv); m.readBy = (m.readBy || []).map(cv);
    m.viewedOnceBy = (m.viewedOnceBy || []).map(cv);
    if (m.reactions) { const r = {}; for (const [k, v] of Object.entries(m.reactions)) r[cv(k)] = v; m.reactions = r; }
    if (m.pollVotes) { const r = {}; for (const [k, v] of Object.entries(m.pollVotes)) r[cv(k)] = v; m.pollVotes = r; } }
  for (const g of Object.values(db.groups)) { g.admin = cv(g.admin); g.members = g.members.map(cv);
    g.admins = (g.admins || [g.admin]).map(cv); }
  for (const ch of Object.values(db.channels)) { ch.owner = cv(ch.owner);
    ch.followers = (ch.followers || []).map(cv); }
  for (const cm of Object.values(db.communities)) { cm.owner = cv(cm.owner);
    cm.members = (cm.members || []).map(cv); }
  for (const post of db.channelPosts) { if (post.reactions) { const r = {};
    for (const [k, v] of Object.entries(post.reactions)) r[cv(k)] = v; post.reactions = r; } }
  for (const s of db.statuses) { s.phone = cv(s.phone); normalizeStatus(s);
    s.viewers = s.viewers.map(v => ({ phone: cv(v.phone), ts: v.ts }));
    s.reactions = s.reactions.map(r => ({ phone: cv(r.phone), emoji: r.emoji }));
    s.mentions = s.mentions.map(cv);
    if (s.repostOf) s.repostOf.phone = cv(s.repostOf.phone);
    s.exceptPhones = (s.exceptPhones || []).map(cv); }
  invalidateRelIndex();
}
function canSee(viewer, u, field) {
  if (!viewer || viewer.phone === u.phone) return true;
  const mode = (u.privacy && u.privacy[field]) || 'all';
  if (mode === 'all') return true;
  if (mode === 'none') return false;
  // contacts: اللي صاحب البيانات نفسه بعت لهم رسالة مباشرة بس.
  // اللي بعت له هو، أو اللي معاه في مجموعة (أي حد يقدر يضيفه
  // لمجموعة)، ما بيتحسبش جهة اتصال وما يشوفش الصورة/النبذة/
  // آخر ظهور لما الخصوصية «جهات اتصالي».
  if (syncedContact(u.phone, viewer.phone)) return true;
  return hasDirect(u.phone, viewer.phone);
}
const pubUser = (u, viewer) => {
  if (!u) return null;
  const self = !!(viewer && viewer.phone === u.phone);
  // الحظر في أي اتجاه يخفي الصورة والنبذة وآخر ظهور والكتابة
  const blocked = !self && !!viewer
    && (isBlockedBy(u.phone, viewer.phone) || isBlockedBy(viewer.phone, u.phone));
  const typingRaw = u.typingTo || '';
  const typingTarget = typingRaw.startsWith('rec:') ? typingRaw.slice(4) : typingRaw;
  // «بيكتب…» بتظهر للمقصود بالكتابة بس، مش لأي حد يشوف البروفايل
  // أو يزامن مجموعة مشتركة (كانت بتكشف بيكلم مين دلوقتي)
  const typingHidden = !!(u.privacy
    && ((u.privacy.hideTyping && !typingRaw.startsWith('rec:'))
      || (u.privacy.hideRecording && typingRaw.startsWith('rec:'))));
  const typingVisible = !blocked && !typingHidden
    && (self || (!!viewer && typingTarget === viewer.phone));
  return { phone: u.phone,
    name: u.phone === 'pluschat' ? OFFICIAL_NAME : u.name,
    // العلامة الزرقاء للحساب الرسمي بس، ومربوطة بهويته الداخلية
    // مش باسمه ولا باسم مستخدم يقدر حد يختاره فيقلّدها.
    verified: u.phone === 'pluschat',
    plusBadge: !!u.plusBadge,
    username: u.username || '',
    about: (!blocked && canSee(viewer, u, 'about')) ? (u.about || '') : '',
    photo: (!blocked && canSee(viewer, u, 'photo')) ? (u.photo || '') : '',
    lastSeen: self ? (u.lastSeen || 0)
      : blocked ? 0
      : (u.privacy && u.privacy.hideOnline) ? 0
      : (u.privacy && u.privacy.freezeLastSeen) ? (u.frozenLastSeen || 0)
      : canSee(viewer, u, 'lastSeen') ? (u.lastSeen || 0) : 0,
    typingTo: typingVisible ? typingRaw : '',
    typingAt: typingVisible ? (u.typingAt || 0) : 0 };
};
// ---------- مكتبة ملصقات المستخدم (مزامنة مع الحساب) ----------
// خاصة بصاحب الحساب بس: بتتخزن على user.stickerLib، ومش بتطلع في
// pubUser ولا لأي مستخدم تاني، وحذف الحساب بيمسحها مع سجل المستخدم
// نفسه، وتغيير الرقم بينقلها مع الحساب. المفضلة والمحذوفات
// (tombstones) ممكن تشاور على ملصقات مدمجة في التطبيق مش موجودة في
// items، فمش بنشترط وجودها فيها.
const stickerTextOk = (v, max) => typeof v === 'string' && v.length <= max
  && !/[\u0000-\u001f\u007f]/.test(v);
// media لازم تكون base64 قانونية صريحة (من غير data: ولا مسافات ولا
// أسطر) لصورة PNG أو GIF أو WebP فعلًا — فحص magic bytes بعد فكها،
// وإعادة ترميزها لازم ترجع نفس النص بالظبط (padding سليم).
function stickerMediaOk(media) {
  if (typeof media !== 'string' || !media
      || media.length > MAX_STICKER_MEDIA || media.length % 4 !== 0
      || !/^[A-Za-z0-9+/]+={0,2}$/.test(media)) return false;
  const buf = Buffer.from(media, 'base64');
  if (!buf.length || buf.toString('base64') !== media) return false;
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50
      && buf[2] === 0x4e && buf[3] === 0x47 && buf[4] === 0x0d
      && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a) return true;
  const head = buf.subarray(0, 12).toString('latin1');
  if (head.startsWith('GIF87a') || head.startsWith('GIF89a')) return true;
  return buf.length >= 12 && head.startsWith('RIFF')
    && head.slice(8, 12) === 'WEBP';
}
function stickerIdListOk(list) {
  if (!Array.isArray(list) || list.length > MAX_STICKER_IDS) return null;
  const seen = new Set(); const out = [];
  for (const id of list) {
    if (!stickerTextOk(id, 128) || !id) return null;
    if (!seen.has(id)) { seen.add(id); out.push(id); }
  }
  return out;
}
// تحقق صارم من مكتبة كاملة جاية في PUT: التلات قوائم لازم ييجوا
// (نقص واحدة يرفض بدل ما يمسحها بالغلط)، وأي تجاوز للحدود يرفض
// الكل بـ400 من غير ما يلمس المكتبة المتخزنة. بيرجع {lib} أو {error}.
function validateStickerLib(b) {
  if (!Array.isArray(b.items) || !Array.isArray(b.favorites)
      || !Array.isArray(b.deletedIds))
    return { error: 'مكتبة الملصقات لازم تيجي items وfavorites وdeletedIds' };
  if (b.items.length > MAX_STICKER_ITEMS)
    return { error: 'ملصقات كتير أوي (الحد ' + MAX_STICKER_ITEMS + ' ملصق)' };
  const favorites = stickerIdListOk(b.favorites);
  const deletedIds = stickerIdListOk(b.deletedIds);
  if (!favorites || !deletedIds)
    return { error: 'المفضلة أو المحذوفات كتير أوي أو فيها معرفات غير صحيحة' };
  const seen = new Set(); const items = [];
  for (const it of b.items) {
    if (!it || typeof it !== 'object' || Array.isArray(it)
        || !stickerTextOk(it.id, 128) || !it.id || seen.has(it.id)
        || (it.cat !== undefined && !stickerTextOk(it.cat, 64))
        || (it.name !== undefined && !stickerTextOk(it.name, 120))
        || (it.animated !== undefined && typeof it.animated !== 'boolean'))
      return { error: 'بيانات ملصق غير صحيحة في المكتبة' };
    if (typeof it.media === 'string' && it.media.length > MAX_STICKER_MEDIA)
      return { error: 'ملصق كبير أوي (الحد حوالي 550KB)' };
    if (!stickerMediaOk(it.media))
      return { error: 'ملصق تالف أو صيغته مش PNG أو GIF أو WebP' };
    seen.add(it.id);
    items.push({ id: it.id, cat: it.cat || '', name: it.name || '',
      animated: !!it.animated, media: it.media });
  }
  return { lib: { items, favorites, deletedIds } };
}
// شكل المكتبة زي ما بترجع لصاحبها بس في GET — حقول معروفة بس،
// وغيابها (حساب لسه ما زامنش) بيرجع قوائم فاضية.
function pubStickerLib(u) {
  const lib = (u.stickerLib && typeof u.stickerLib === 'object'
    && !Array.isArray(u.stickerLib)) ? u.stickerLib : {};
  const ids = v => Array.isArray(v)
    ? v.filter(x => typeof x === 'string') : [];
  return {
    items: Array.isArray(lib.items)
      ? lib.items.filter(it => it && typeof it === 'object').map(it => ({
          id: String(it.id || ''), cat: String(it.cat || ''),
          name: String(it.name || ''), animated: !!it.animated,
          media: String(it.media || '') }))
      : [],
    favorites: ids(lib.favorites),
    deletedIds: ids(lib.deletedIds) };
}
const pubGroup = g => ({ id: g.id, name: g.name, admin: g.admin, members: g.members,
  description: g.description || '', photo: g.photo || '',
  admins: (g.admins && g.admins.length) ? g.admins : [g.admin],
  communityId: g.communityId || '', createdAt: g.createdAt,
  adminsOnly: !!g.adminsOnly, inviteCode: g.inviteCode || '' });
const isGroupAdmin = (g, phone) => g.admin === phone || (g.admins || []).includes(phone);
function channelSummary(ch, mePhone) {
  const posts = db.channelPosts.filter(x => x.channelId === ch.id);
  const last = posts.length ? posts[posts.length - 1] : null;
  return { id: ch.id, name: ch.name, description: ch.description || '', photo: ch.photo || '',
    // رقم مالك القناة مش بيظهر للمتابعين ولا في الاكتشاف
    owner: ch.owner === mePhone ? ch.owner : '',
    followers: (ch.followers || []).length,
    following: (ch.followers || []).includes(mePhone), mine: ch.owner === mePhone,
    muted: (ch.mutedBy || []).includes(mePhone),
    shareUrl: 'https://pluschat-eg.github.io/plus-chat/?channel='
      + encodeURIComponent(ch.id),
    createdAt: ch.createdAt,
    lastPost: last ? { body: last.body, kind: last.kind, ts: last.ts } : null };
}
function communitySummary(cm, mePhone) {
  const joinedCm = cm.owner === mePhone || (cm.members || []).includes(mePhone);
  return { id: cm.id, name: cm.name, description: cm.description || '', photo: cm.photo || '',
    // رقم صاحب المجتمع للأعضاء بس، مش لأي حد بيتصفح الاكتشاف
    owner: joinedCm ? cm.owner : '',
    members: (cm.members || []).length, groupIds: cm.groupIds || [],
    groups: (cm.groupIds || []).filter(id => db.groups[id]).map(id => {
      const g = db.groups[id];
      // تفاصيل المجموعة وأرقام أعضائها للأعضاء بس؛ غير العضو يشوف الاسم والعدد
      return g.members.includes(mePhone) ? pubGroup(g)
        : { id: g.id, name: g.name, description: g.description || '',
            photo: g.photo || '', memberCount: g.members.length,
            members: [], admins: [], admin: '', communityId: cm.id,
            createdAt: g.createdAt };
    }),
    mine: cm.owner === mePhone,
    joined: joinedCm,
    createdAt: cm.createdAt };
}
// تفاعلات منشور القناة: العميل محتاج العدد وتفاعله هو بس، فأرقام
// باقي المتفاعلين بتتحول لمفاتيح مجهولة ثابتة بدل أرقامهم الحقيقية
function pubChannelPost(post, mePhone) {
  const reactions = {};
  for (const [ph, emoji] of Object.entries(post.reactions || {}))
    reactions[ph === mePhone ? ph
      : 'u' + crypto.createHash('sha256').update(ph).digest('hex').slice(0, 16)] = emoji;
  return Object.assign({}, post, { reactions });
}
const blockedEither = (a, b) => isBlockedBy(a, b) || isBlockedBy(b, a);
function pruneExpiredMessages() {
  const now = Date.now();
  const before = db.messages.length;
  db.messages = db.messages.filter(m => !(m.expiresAt && m.expiresAt < now));
  if (db.messages.length !== before) { invalidateRelIndex(); save(); }
}
function isBlockedBy(ownerPhone, otherPhone) {
  const o = db.users[ownerPhone];
  return !!(o && o.blocked && o.blocked.includes(otherPhone));
}
function pubMessage(m, viewerPhone, nomedia) {
  // v1.1.5 سرعة الشات: المزامنة من غير base64 الميديا (nomedia=1) —
  // المصغرة الصغيرة بس بتسافر مع الرسالة، والميديا الكاملة بتتحمل
  // مرة واحدة من /api/messages/media وتتحفظ على الجهاز.
  let out = m;
  if (m.viewOnce) {
    const by = m.viewedOnceBy || [];
    const viewed = m.from === viewerPhone
      ? (by.length > 0 || !!m.viewedOnce)
      : (by.includes(viewerPhone) || (!!m.viewedOnce && !m.media && !m.body));
    // المصغرة ما بتطلعش لأي حد قبل الفتح ولا بعده (ولا للمرسل):
    // هي نسخة من الصورة نفسها وبتكشفها من غير ما تتفتح.
    out = Object.assign({}, m, { viewedOnce: viewed, thumb: '' });
    if (viewed && m.from !== viewerPhone) {
      out.media = ''; out.body = '';
    }
    // نص العرض مرة واحدة ما يطلعش في المزامنة قبل الفتح أصلًا:
    // المستلم بياخده مرة واحدة بس من إجراء الفتح نفسه.
    if (m.kind === 'text' && m.from !== viewerPhone) out.body = '';
  }
  if (nomedia && out.media) {
    if (out === m) out = Object.assign({}, m);
    out.mediaBytes = out.media.length;
    out.media = '';
  }
  return out;
}
function pruneStatuses() {
  const now = Date.now();
  const before = db.statuses.length;
  db.statuses = db.statuses.filter(s => now - s.ts < STATUS_TTL);
  if (db.statuses.length !== before) save();
}


// ---------- مكالمات صوت وفيديو (WebRTC signaling) ----------
// حالة المكالمة النشطة في الذاكرة بس (إعادة تشغيل السيرفر بتنهي أي مكالمة
// جارية)، وسجل المكالمات بيتحفظ في قاعدة البيانات. الإشارات (offer/answer/
// ICE) بتتنقل بالاستطلاع (polling) من التطبيق كل ثانية أثناء المكالمة،
// والمكالمة الواردة بتوصل بإشعار FCM عالي الأولوية والتطبيق مقفول.
const activeCalls = new Map(); // callId -> call
function callBusy(phone) {
  for (const c of activeCalls.values())
    if ((c.state === 'ringing' || c.state === 'active')
        && (c.from === phone || c.to === phone)) return c;
  return null;
}
function logCall(c, status) {
  const endedAt = Date.now();
  const durationSec = c.answeredAt
    ? Math.max(0, Math.round((endedAt - c.answeredAt) / 1000)) : 0;
  db.calls.push({ id: c.id, from: c.from, to: c.to, video: !!c.video,
    status, ts: c.createdAt, answeredAt: c.answeredAt || 0,
    endedAt, durationSec });
  if (db.calls.length > 2000) db.calls = db.calls.slice(-2000);
  addCallMessage(c, endedAt, durationSec);
  save();
}
// سطر المكالمة جوه المحادثة زي واتساب: أيقونة ونوع ومدة، والفائتة
// بالأحمر عند المستلم، والدوس عليها يعاود الاتصال. نوعها text وبادئة
// clientId محجوزة للسيرفر (call-) عشان تظهر حتى في النسخ الأقدم
// ومحدش يقدر يزوّرها برسالة عادية.
function addCallMessage(c, endedAt, durationSec) {
  const clientId = 'call-' + c.id;
  if (db.messages.some(m => m.clientId === clientId)) return;
  const two = n => String(n).padStart(2, '0');
  const time = (durationSec >= 3600
    ? Math.floor(durationSec / 3600) + ':' + two(Math.floor(durationSec / 60) % 60)
    : String(Math.floor(durationSec / 60))) + ':' + two(durationSec % 60);
  const body = (c.video ? '📹 مكالمة فيديو' : '📞 مكالمة صوتية')
    + (c.answeredAt ? ' • ' + time : ' • لم يتم الرد');
  // المكالمة اللي اترد عليها مش «رسالة غير مقروءة»؛ الفائتة تفضل
  // غير مقروءة عند المستلم لحد ما يفتح المحادثة.
  const seenAt = c.answeredAt ? endedAt : null;
  const msg = { id: crypto.randomBytes(8).toString('hex'), seq: ++db.seq,
    clientId, from: c.from, to: c.to, groupId: '', kind: 'text', body,
    media: '', thumb: '', replyTo: null, forwarded: false, reactions: {},
    editedAt: null, deletedForAll: false, ts: c.createdAt,
    deliveredAt: seenAt, readAt: seenAt, deliveredBy: [], readBy: [],
    extra: '', viewOnce: false, viewedOnce: false, viewedOnceBy: [],
    disappearSec: 0, expiresAt: null, pollVotes: {}, mentions: [] };
  db.messages.push(msg);
  indexMessage(msg);
  wsNotify([c.from, c.to], 'message');
}
function finishCall(c, status) {
  if (c.state === 'ended') return;
  const wasRinging = c.state === 'ringing';
  c.state = 'ended'; c.endStatus = status; c.endedAt = Date.now();
  if (c.timer) { clearTimeout(c.timer); c.timer = null; }
  if (c.pushTimers) { for (const t of c.pushTimers) clearTimeout(t); c.pushTimers = []; }
  logCall(c, status);
  // إشعار إلغاء عشان شاشة الرنين تقفل عند الطرف التاني لو التطبيق مقفول،
  // وإشعار مكالمة فائتة للمستلم لو الرنين خلص من غير رد (v0.9.0)
  if (status === 'missed') notifyCallEvent(c, 'missed-call');
  else if (wasRinging) notifyCallEvent(c, 'call-cancelled');
  // نخلي الحالة قابلة للاستطلاع شوية عشان الطرف التاني يعرف إنها خلصت
  setTimeout(() => activeCalls.delete(c.id), 60000).unref();
}
function expireRinging(c) {
  if (c.state === 'ringing') finishCall(c, 'missed');
}
function sweepCalls() {
  const now = Date.now();
  for (const c of activeCalls.values())
    if (c.state === 'ringing' && now - c.createdAt > CALL_RING_TIMEOUT_MS)
      expireRinging(c);
}
function notifyCallEvent(c, type) {
  wsNotify([c.from, c.to], 'call');
  if (!fcm.enabled) return 0;
  let attempted = 0;
  const targetPhone = (type === 'incoming-call' || type === 'missed-call') ? c.to : null;
  const targets = targetPhone ? [targetPhone]
    : [c.from, c.to];
  const caller = db.users[c.from];
  for (const ph of targets) {
    const u = db.users[ph];
    if (!u || u.adminBlocked) continue;
    if ((type === 'incoming-call' || type === 'missed-call')
        && isBlockedBy(ph, c.from)) continue;
    const np = u.notifPrefs || {};
    if (type === 'missed-call' && (np.enabled === false || np.dnd)) continue;
    // to = الحساب المستلم (في call-cancelled كل طرف بياخد رقمه هو)
    const data = { type, callId: c.id, from: c.from, to: ph,
      name: caller ? caller.name : c.from,
      video: c.video ? '1' : '0', ts: String(c.createdAt),
      title: caller ? caller.name : c.from,
      body: type === 'missed-call'
        ? (c.video ? 'مكالمة فيديو فائتة 📹' : 'مكالمة صوتية فائتة 📞')
        : (c.video ? 'مكالمة فيديو واردة 📹' : 'مكالمة صوتية واردة 📞') };
    const seen = new Set();
    for (const tok of Object.keys(db.tokens)) {
      const e = db.tokens[tok];
      if (!e || typeof e !== 'object' || e.phone !== ph || !e.fcmToken) continue;
      if (e.expiresAt && e.expiresAt < Date.now()) continue;
      if (seen.has(e.fcmToken)) continue;
      seen.add(e.fcmToken);
      attempted++;
      const fcmToken = e.fcmToken;
      fcm.send(fcmToken, data,
        { ttlSec: 60, collapseKey: type + '-' + c.id }).then(r => {
        if (r && r.dead) {
          let changed = false;
          for (const t2 of Object.keys(db.tokens)) {
            const e2 = db.tokens[t2];
            if (e2 && typeof e2 === 'object' && e2.fcmToken === fcmToken) {
              delete e2.fcmToken; changed = true;
            }
          }
          if (changed) save();
        }
      }).catch(() => {});
    }
  }
  // سجل آمن من غير أرقام/توكنات: لو مفيش جهاز مسجل للمستلم
  // الإشعار ما راحش أصلًا، وده يبان في اللوج بدل الصمت.
  if (type === 'incoming-call' && attempted === 0)
    logEvent('call_push_no_token', { video: c.video ? '1' : '0' });
  return attempted;
}
// محاولتا إعادة لإشعار الرنين لو الجهاز ما أكّدش إنه بيرن:
// الأولى بعد CALL_PUSH_RETRY_MS والتانية بعد ضعفها، وبيقفوا
// فورًا مع الرد/الإلغاء/انتهاء الرنين أو تأكيد الرنين.
function scheduleCallPushRetries(c) {
  c.pushTimers = [CALL_PUSH_RETRY_MS, CALL_PUSH_RETRY_MS * 2 + 2000]
    .map(delay => {
      const t = setTimeout(() => {
        if (c.state !== 'ringing' || c.ringingAck) return;
        try { notifyCallEvent(c, 'incoming-call'); }
        catch (e) { console.error('call push retry error:', e && e.message); }
      }, delay);
      if (t.unref) t.unref();
      return t;
    });
}
function pubCall(c, mePhone) {
  const peerPhone = c.from === mePhone ? c.to : c.from;
  const peer = db.users[peerPhone];
  return { id: c.id, from: c.from, to: c.to, video: !!c.video,
    state: c.state, endStatus: c.endStatus || '',
    direction: c.from === mePhone ? 'outgoing' : 'incoming',
    peer: peerPhone, peerName: peer ? peer.name : peerPhone,
    peerPhoto: peer && canSee(db.users[mePhone], peer, 'photo') ? (peer.photo || '') : '',
    ringingAck: !!c.ringingAck, createdAt: c.createdAt,
    answeredAt: c.answeredAt || 0 };
}

// ---------- إشعارات FCM ----------
function pushPreview(msg) {
  if (msg.viewOnce) return 'رسالة تُعرض مرة واحدة';
  switch (msg.kind) {
    case 'image': return msg.body ? '📷 ' + msg.body.slice(0, 100) : '📷 صورة';
    case 'voice': return '🎤 رسالة صوتية';
    case 'video': return '🎬 فيديو';
    case 'document': return '📄 مستند';
    case 'location': return '📍 موقع';
    case 'contact': return '👤 جهة اتصال';
    case 'poll': return '📊 استطلاع رأي';
    case 'sticker': return 'ملصق';
    default: return String(msg.body || '').slice(0, 140);
  }
}
// إرسال إشعار للمستلمين بعد حفظ رسالة جديدة. بيحترم الحظر وكتم المحادثة
// وإيقاف الإشعارات وعدم الإزعاج وإخفاء المعاينة (من إعدادات كل مستخدم
// المتزامنة من التطبيق). التوكنات الميتة بتتشال من الجلسات.
// بترجع حالة الإشعار للسجل الآمن: ok = اتبعت لمزود FCM، skip =
// مفيش إشعار (FCM مقفول/مفيش توكن/كتم/حظر)، والفشل المتزامن
// بيتلقط عند المستدعي كـfail.
function notifyNewMessage(msg, group) {
  // إشعار WS فوري للمستلمين (حتى لو FCM مقفول/مكتوم: ده مزامنة
  // صامتة مش إشعار ظاهر، والتطبيق بيقرر يعرض إيه)
  wsNotify(group ? group.members.filter(ph => ph !== msg.from) : [msg.to],
    'message');
  // مراسلة نفسك: مزامنة للأجهزة التانية بس، من غير إشعار ظاهر لصاحبها
  if (!group && msg.to === msg.from) return 'skip';
  if (!fcm.enabled) return 'skip';
  const sender = db.users[msg.from];
  const senderName = sender ? sender.name : msg.from;
  const peerKey = group ? 'g:' + group.id : msg.from;
  const recipients = group
    ? group.members.filter(ph => ph !== msg.from)
    : [msg.to];
  let attempted = 0;
  for (const ph of recipients) {
    const u = db.users[ph];
    if (!u || u.adminBlocked) continue;
    if (isBlockedBy(ph, msg.from)) continue;
    const np = u.notifPrefs || {};
    const mentioned = group && (msg.mentions || []).includes(ph);
    if (np.enabled === false) continue;
    // المنشن بيصحي حتى لو المجموعة مكتومة/عدم إزعاج (زي واتساب)
    if (!mentioned && np.dnd) continue;
    if (!mentioned && (np.muted || []).includes(peerKey)) continue;
    const title = np.hidePreview ? 'بلس شات'
      : (group ? group.name + ' • ' + senderName : senderName);
    const body = np.hidePreview ? 'عندك رسالة جديدة' : pushPreview(msg);
    let silentMsg = false;
    try { silentMsg = JSON.parse(msg.extra || '{}').silent === true; }
    catch (e) { }
    const data = { type: 'message', peer: peerKey, to: ph,
      silent: silentMsg ? '1' : '',
      name: group ? group.name : senderName,
      title, body, sender: msg.from,
      groupId: group ? group.id : '', msgId: msg.id, ts: String(msg.ts) };
    const seen = new Set();
    for (const tok of Object.keys(db.tokens)) {
      const e = db.tokens[tok];
      if (!e || typeof e !== 'object' || e.phone !== ph || !e.fcmToken) continue;
      if (e.expiresAt && e.expiresAt < Date.now()) continue;
      if (seen.has(e.fcmToken)) continue;
      seen.add(e.fcmToken);
      attempted++;
      const fcmToken = e.fcmToken;
      fcm.send(fcmToken, data).then(r => {
        if (r && r.dead) {
          let changed = false;
          for (const t2 of Object.keys(db.tokens)) {
            const e2 = db.tokens[t2];
            if (e2 && typeof e2 === 'object' && e2.fcmToken === fcmToken) {
              delete e2.fcmToken; changed = true;
            }
          }
          if (changed) save();
        }
      }).catch(() => logEvent('push_failed', { kind: msg.kind }));
    }
  }
  return attempted > 0 ? 'ok' : 'skip';
}

async function handleRequest(req, res) {
  res._req = req;
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  if (req.method === 'OPTIONS') return send(res, 200, {});
  // /health من غير مصادقة: حالة تشغيل بس، من غير أعداد مستخدمين/مجموعات
  if (p === '/admin' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
      'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; "
        + "style-src 'unsafe-inline'; img-src data:; connect-src 'self'; "
        + "frame-ancestors 'none'; base-uri 'none'; form-action 'none'" });
    return res.end(ADMIN_PAGE);
  }
  if (p === '/health') return send(res, 200, { ok: true, app: 'plus-chat', version: SERVER_VERSION,
    storage: storage.mode, push: fcm.enabled, turn: turn.configured,
    turnVerified: turn.status ? turn.status().verified : null, ws: true,
    mail: mailer.enabled, e2eeDirectory: E2EE_DIRECTORY_ENABLED && !e2eeDirectoryBroken,
    groupCalls: GROUP_CALLS_ENABLED,
    mediaStorage: mediaStorage.configured,
    mediaSeparation: storage.mediaSeparation,
    relationalDualWrite: storage.dualWrite });

  // بيانات تحديث التطبيق من غير مصادقة (updates.js): رقم الإصدار وحجمه
  // وبصمته وكلام «إيه الجديد» بالمصري. نسخة Play/المالك من غير رابط APK.
  if (p === '/api/app-update' && req.method === 'GET') {
    return send(res, 200, appUpdates.updateInfo(
      appUpdates.loadReleases(process.env),
      url.searchParams.get('versionCode'),
      url.searchParams.get('channel')));
  }

  if ((p === '/api/register' || p === '/api/login') && req.method === 'POST') {
    const b = await readBody(req, res);
    if (b.__invalidBody) return;
    if (b.__invalidBody) return;
    const { phone, name, about, photo, device, password, email } = b;
    if (photo !== undefined && photo !== null && String(photo).length > MAX_PHOTO)
      return send(res, 413, { error: 'صورة البروفايل كبيرة أوي' });
    const ph = normPhone(phone);
    if (!ph || ph.length < 7 || ph === 'pluschat')
      return send(res, 400, { error: 'رقم هاتف غير صحيح' });
    const attemptKey = ph + '|' + clientIp(req);
    if (loginLockActive(req, attemptKey))
      return send(res, 429, { error: 'محاولات دخول كتير غلط. استنى ١٥ دقيقة وحاول تاني.' });
    const existing = db.users[ph];
    if (!existing && db.settings && (db.settings.maintenance
        || (db.settings.flags && db.settings.flags.registration === false)))
      return send(res, 503, { error: db.settings.maintenance
        ? (db.settings.maintenanceMsg || 'بلس شات في صيانة دلوقتي، جرّب بعد شوية')
        : 'التسجيل مقفول مؤقتًا' });
    if (!existing) {
      // حساب جديد: كلمة سر إلزامية
      if (!validNewPassword(password))
        return send(res, 400, { error: 'اكتب كلمة سر من ٨ لـ ٢٥٦ حرف أو رقم' });
      if (!name || !String(name).trim())
        return send(res, 400, { error: 'اكتب اسمك' });
      if (looksOfficial(name))
        return send(res, 409, { error: 'الاسم ده محجوز للحساب الرسمي' });
      // الإيميل إجباري: هو طريق استرجاع كلمة السر الوحيد، ومن غيره
      // الحساب بيضيع أول ما صاحبه ينسى كلمة السر.
      const regEmail = normEmail(email);
      if (!validEmail(regEmail))
        return send(res, 400, { needsEmail: true,
          error: 'اكتب إيميل صحيح — هنحتاجه لو نسيت كلمة السر' });
      if (emailOwner(regEmail))
        return send(res, 409, { error: 'الإيميل ده مسجل على حساب تاني في بلس شات' });
      if (budgetExceeded('register|' + clientIp(req), 1,
          REGISTER_RATE_LIMIT_PER_HOUR))
        return send(res, 429, { error: 'حسابات جديدة كتير من العنوان ده. استنى شوية وحاول تاني.' });
      db.users[ph] = { phone: ph, name: String(name).slice(0, 60),
        about: String(about || 'أهلاً! أنا بستخدم بلس شات').slice(0, 140),
        createdAt: Date.now(), lastSeen: Date.now(), blocked: [],
        passwordHash: hashPassword(String(password)), email: regEmail,
        photo: photo ? String(photo) : '', username: '', device: String(device || ''),
        privacy: { lastSeen: 'all', photo: 'all', about: 'all' } };
      const token = issueToken(ph, device);
      loginSucceeded(attemptKey);
      save();
      return send(res, 200, { token, user: pubUser(db.users[ph], db.users[ph]),
        hasPassword: true, hasEmail: true, email: regEmail });
    }
    if (existing.adminBlocked)
      return send(res, 403, { error: 'حسابك محظور من إدارة بلس شات' });
    if (!existing.passwordHash) {
      // حساب قديم من قبل كلمات السر (الدفعة ٢ — أمان): المسار غير
      // المصادق ده ما يعيّنش كلمة سر ولا يصدر توكن ولا يلغي توكنات
      // أبدًا، مهما اتبعتت كلمة سر — وإلا أي حد يعرف الرقم يسرق
      // الحساب. التعيين بيحصل بس من جهاز مسجل أصلاً بتوكن صالح عبر
      // POST /api/account/set-password (التطبيق بيطلبها عند الفتح).
      // محاولة بكلمة سر هنا بتتحسب في حد المحاولات؛ من غير كلمة سر
      // لأ (توافق مع محاولات التطبيق القديم التلقائية).
      if (password) recordLoginFailure(req, attemptKey);
      return send(res, 403, { needsPassword: true,
        legacyPasswordSetupRequired: true,
        error: 'حسابك اتعمل قبل كلمات السر. عيّن كلمة سرك من جهازك المسجل أصلاً على بلس شات، وبعدها سجّل دخولك بيها هنا.' });
    }
    // حساب بكلمة سر: من غير كلمة سر صحيحة مفيش توكن.
    // غياب كلمة السر مش محاولة دخول فاشلة: التطبيق القديم كان بيحاول
    // auto-register من غير كلمة سر تلقائيًا (مزامنة/جهات اتصال)، وحساب
    // المحاولات دي كان بيقفل الدخول الحقيقي ١٥ دقيقة بـ429. الكلمة الغلط
    // الفعلية بس هي اللي بتتحسب في قفل المحاولات.
    if (!password || !String(password))
      return send(res, 401, { needsLogin: true,
        error: 'سجّل دخولك بكلمة السر' });
    if (!verifyPassword(String(password), existing.passwordHash)) {
      recordLoginFailure(req, attemptKey);
      return send(res, 401, { error: 'رقم الموبايل أو كلمة السر غلط' });
    }
    // تحقق بخطوتين (v1.1.0): PIN من ٦ أرقام بعد كلمة السر، هاشه
    // بس اللي بيتخزن، والغلط بيتحسب في قفل المحاولات زي كلمة السر
    if (existing.twoStepPinHash) {
      if (!b.pin)
        return send(res, 401, { needsPin: true,
          error: 'اكتب رمز التحقق بخطوتين (٦ أرقام)' });
      if (!verifyPassword(String(b.pin), existing.twoStepPinHash)) {
        recordLoginFailure(req, attemptKey);
        return send(res, 401, { needsPin: true, error: 'رمز التحقق غلط' });
      }
    }
    loginSucceeded(attemptKey);
    if (device) existing.device = String(device);
    existing.lastSeen = Date.now();
    const token = issueToken(ph, device);
    save();
    return send(res, 200, { token, user: pubUser(existing, existing), hasPassword: true,
      hasEmail: !!existing.email, email: existing.email || '' });
  }


  // ---------- نسيت كلمة السر (من غير مصادقة) ----------
  // الرد واحد سواء الإيميل مسجل ولا لأ (ما نكشفش مين مسجل عندنا)،
  // والكود بيتبعت للإيميل المسجل بس. حدود: ١٠ طلبات/ساعة للعنوان
  // و٣ أكواد/ساعة للإيميل الواحد.
  if (p === '/api/account/forgot-password' && req.method === 'POST') {
    const b = await readBody(req, res);
    if (b.__invalidBody) return;
    if (!mailer.enabled)
      return send(res, 503, { error: 'خدمة إيميل الاسترجاع لسه مش مفعّلة على السيرفر. كلّم إدارة بلس شات.' });
    const em = normEmail(b.email);
    if (!validEmail(em))
      return send(res, 400, { error: 'اكتب إيميل صحيح' });
    if (budgetExceeded('forgot-ip|' + clientIp(req), 1, 10)
        || budgetExceeded('forgot|' + em, 1, 3))
      return send(res, 429, { error: 'طلبات كتير في وقت قصير. استنى شوية وحاول تاني.' });
    prunePasswordResets();
    const owner = emailOwner(em);
    if (owner && !owner.adminBlocked && owner.passwordHash) {
      const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
      const salt = crypto.randomBytes(16).toString('hex');
      db.passwordResets[owner.phone] = {
        codeHash: resetCodeHash(owner.phone, salt, code), salt,
        expiresAt: Date.now() + RESET_CODE_TTL_MS, attempts: 0 };
      save();
      try {
        await mailer.send(em, 'كود استرجاع كلمة سر بلس شات',
          'أهلاً ' + (owner.name || '') + '،\n\n'
          + 'كود استرجاع كلمة سر حسابك في بلس شات هو: ' + code + '\n'
          + 'الكود صالح ١٠ دقايق بس، وبيشتغل مرة واحدة.\n\n'
          + 'لو ما طلبتش الاسترجاع ده، تجاهل الإيميل وحسابك زي ما هو.\n'
          + 'ما تبعتش الكود ده لأي حد — إدارة بلس شات ما بتطلبوش أبدًا.');
        logEvent('password_reset_sent', {});
      } catch (e) {
        delete db.passwordResets[owner.phone]; save();
        logEvent('password_reset_mail_failed', {});
      }
    }
    return send(res, 200, { ok: true,
      message: 'لو الإيميل ده مسجل عندنا، هيوصلك كود من ٦ أرقام. بص في البريد الوارد والمزعج (Spam).' });
  }

  if (p === '/api/account/reset-password' && req.method === 'POST') {
    const b = await readBody(req, res);
    if (b.__invalidBody) return;
    const em = normEmail(b.email);
    const code = String(b.code || '').trim()
      .replace(/[\u0660-\u0669]/g, d => d.charCodeAt(0) - 0x660);
    if (!validEmail(em) || !/^\d{6}$/.test(code))
      return send(res, 400, { error: 'اكتب الإيميل والكود اللي وصلك (٦ أرقام)' });
    if (!validNewPassword(b.newPassword))
      return send(res, 400, { error: 'اكتب كلمة سر جديدة من ٨ لـ ٢٥٦ حرف أو رقم' });
    if (budgetExceeded('reset-ip|' + clientIp(req), 1, 30))
      return send(res, 429, { error: 'محاولات كتير في وقت قصير. استنى شوية وحاول تاني.' });
    prunePasswordResets();
    const owner = emailOwner(em);
    const rec = owner ? db.passwordResets[owner.phone] : null;
    const badCode = () => send(res, 401,
      { error: 'الكود غلط أو خلصت مدته. اطلب كود جديد وحاول تاني.' });
    if (!owner || owner.adminBlocked || !rec) return badCode();
    const given = Buffer.from(resetCodeHash(owner.phone, rec.salt, code), 'hex');
    const expected = Buffer.from(String(rec.codeHash || ''), 'hex');
    if (given.length !== expected.length
        || !crypto.timingSafeEqual(given, expected)) {
      rec.attempts = (rec.attempts || 0) + 1;
      if (rec.attempts >= RESET_MAX_ATTEMPTS)
        delete db.passwordResets[owner.phone];
      save();
      return badCode();
    }
    // نجاح: كلمة سر جديدة (هاش scrypt بملح)، الكود يموت، وكل
    // الجلسات القديمة تتقفل، وقفل محاولات الدخول يتصفّر عشان صاحب
    // الحساب يدخل على طول. رمز التحقق بخطوتين لو مفعّل بيفضل زي ما هو.
    owner.passwordHash = hashPassword(String(b.newPassword));
    delete db.passwordResets[owner.phone];
    revokeTokens(owner.phone, '', 'password-reset');
    loginSucceeded(owner.phone + '|' + clientIp(req));
    save();
    logEvent('password_reset_done', {});
    return send(res, 200, { ok: true,
      message: 'اتغيرت كلمة السر ✓ سجّل دخولك بيها دلوقتي.' });
  }

  // ---------- لوحة تحكم المطوّر ----------
  // حدود الخصوصية: الإدارة ما بتقراش محادثات المستخدمين الخاصة؛ الصندوق
  // بيعرض بس الرسايل المتبادلة مع الحساب الرسمي.
  // إعدادات عامة آمنة للعميل: صيانة ومفاتيح خصائص بس، بلا أي بيانات
  if (p === '/api/app-config' && req.method === 'GET') {
    const st = db.settings || {};
    return send(res, 200, { maintenance: !!st.maintenance,
      maintenanceMsg: String(st.maintenanceMsg || ''),
      flags: st.flags || {} });
  }

  if (p.startsWith('/api/admin/')) {
    if (!ADMIN_KEY) return send(res, 503, { error: 'لوحة التحكم غير مفعّلة على السيرفر (ADMIN_KEY غير مضبوط)' });
    const adminAttemptKey = 'admin|' + clientIp(req);
    if (loginLocked(adminAttemptKey))
      return send(res, 429, { error: 'محاولات كتير غلط. استنى ١٥ دقيقة وحاول تاني.' });
    const key = String(req.headers['x-admin-key'] || '');
    // مقارنة ثابتة الوقت على هاش المفتاحين (من غير تسريب طول أو محتوى)
    const keyOk = crypto.timingSafeEqual(
      crypto.createHash('sha256').update(key).digest(),
      crypto.createHash('sha256').update(ADMIN_KEY).digest());
    if (!keyOk) {
      loginFailed(adminAttemptKey, 10);
      return send(res, 401, { error: 'مفتاح المطوّر غير صحيح' });
    }
    loginSucceeded(adminAttemptKey);
    const now = Date.now();
    if (p === '/api/admin/stats' && req.method === 'GET') {
      pruneStatuses();
      const users = Object.values(db.users);
      return send(res, 200, {
        users: users.length,
        messages: db.messages.length,
        groups: Object.keys(db.groups).length,
        statuses: db.statuses.length,
        channels: Object.keys(db.channels).length,
        communities: Object.keys(db.communities).length,
        channelPosts: db.channelPosts.length,
        reports: (db.reports || []).length,
        // إحصائيات مجمعة بس (v1.5.8): أعداد وساعات وإصدارات،
        // من غير أسماء أزواج محادثات ولا محتوى رسائل أبدًا
        active7d: users.filter(u => now - (u.lastSeen || 0) < 7 * 24 * 60 * 60 * 1000).length,
        newUsers24h: users.filter(u => now - (u.createdAt || 0) < 24 * 60 * 60 * 1000).length,
        messages24h: db.messages.filter(m => now - m.ts < 24 * 60 * 60 * 1000).length,
        messagesByHour: (() => {
          const hours = new Array(24).fill(0);
          const fmt = new Intl.DateTimeFormat('en-GB',
            { hour: 'numeric', hour12: false, timeZone: 'Africa/Cairo' });
          for (const m of db.messages) {
            if (now - m.ts > 7 * 24 * 60 * 60 * 1000) continue;
            const h = parseInt(fmt.format(new Date(m.ts)), 10) % 24;
            if (h >= 0 && h < 24) hours[h]++;
          }
          return hours;
        })(),
        messageKinds: (() => {
          const kinds = {};
          for (const m of db.messages)
            kinds[m.kind || 'text'] = (kinds[m.kind || 'text'] || 0) + 1;
          return kinds;
        })(),
        appVersions: (() => {
          const versions = {};
          for (const u of users) {
            const v = String(u.appVersion || 'غير معروف').slice(0, 20);
            versions[v] = (versions[v] || 0) + 1;
          }
          return versions;
        })(),
        // ترتيب أكثر المستخدمين استخدامًا (أرقام بس): أيام نشاط
        // ورسائل مبعوتة، من غير محتوى ولا أسماء من يكلمونهم
        usage: (() => {
          const dayMs = 24 * 60 * 60 * 1000;
          const sent = {};
          const msgDays = {};
          let sent24h = 0, sent7d = 0;
          const active24 = new Set(), active7 = new Set();
          for (const m of db.messages) {
            if (!m.from || m.from === 'pluschat'
                || String(m.clientId || '').startsWith('ann-')) continue;
            const e = sent[m.from] || (sent[m.from] =
              { total: 0, d1: 0, d7: 0 });
            e.total++;
            if (now - m.ts < dayMs) { e.d1++; sent24h++; }
            if (now - m.ts < 7 * dayMs) { e.d7++; sent7d++; }
            (msgDays[m.from] || (msgDays[m.from] = new Set()))
              .add(cairoDay(m.ts));
          }
          const weekAgoDay = cairoDay(now - 6 * dayMs);
          const topUsers = users.filter(u => u.phone !== 'pluschat')
            .map(u => {
              const days = new Set([
                ...(Array.isArray(u.activeDays) ? u.activeDays : []),
                ...((msgDays[u.phone] || new Set()))]);
              const days7 = [...days].filter(d => d >= weekAgoDay).length;
              if (now - (u.lastSeen || 0) < dayMs) active24.add(u.phone);
              if (now - (u.lastSeen || 0) < 7 * dayMs) active7.add(u.phone);
              const e = sent[u.phone] || { total: 0, d1: 0, d7: 0 };
              return { phone: u.phone, name: u.name || u.phone,
                activeDays: days.size, activeDays7d: days7,
                sentTotal: e.total, sent24h: e.d1, sent7d: e.d7,
                lastSeen: u.lastSeen || 0,
                appVersion: u.appVersion || '' };
            })
            .sort((a, b) => b.activeDays - a.activeDays
              || b.sentTotal - a.sentTotal || b.sent7d - a.sent7d)
            .slice(0, 20);
          return { sent24h, sent7d,
            activeUsers24h: active24.size, activeUsers7d: active7.size,
            topUsers };
        })(),
        settings: db.settings || {},
        online: users.filter(u => now - (u.lastSeen || 0) < 2 * 60 * 1000).length,
        active24h: users.filter(u => now - (u.lastSeen || 0) < 24 * 60 * 60 * 1000).length,
        groupList: Object.values(db.groups).map(g => ({ id: g.id, name: g.name,
          members: g.members.length, admin: g.admin })),
        statusList: db.statuses.map(st => ({ id: st.id, phone: st.phone,
          name: db.users[st.phone] ? db.users[st.phone].name : st.phone, ts: st.ts, kind: st.kind }))
      });
    }
    // صندوق الوارد: المراسلات مع الحساب الرسمي بس، مش أي محادثة تانية
    if (p === '/api/admin/inbox' && req.method === 'GET') {
      const convs = new Map();
      for (const m of db.messages) {
        const peer = officialPeer(m);
        if (!peer || String(m.clientId || '').startsWith('ann-')) continue;
        const c = convs.get(peer) || { phone: peer, name: (db.users[peer] || {}).name || peer, unread: 0 };
        c.last = m.viewOnce ? '[مرة واحدة]'
          : m.kind === 'text' ? String(m.body).slice(0, 80) : '[' + m.kind + ']';
        c.ts = m.ts;
        if (m.from === peer && !m.readAt) c.unread++;
        convs.set(peer, c);
      }
      return send(res, 200, { conversations: [...convs.values()].sort((a, b) => b.ts - a.ts) });
    }
    if (p === '/api/admin/thread' && req.method === 'POST') {
      const b = await readBody(req, res);
      if (b.__invalidBody) return;
      const peer = String(b.phone || '');
      const list = db.messages.filter(m => officialPeer(m) === peer).slice(-100);
      // لقطة قبل الاستهلاك: «مرة واحدة» اللي جاية للحساب الرسمي تتفتح
      // في الفتحة دي بس، وبعدها تتمسح من السيرفر زي أي مستلم.
      const out = list.map(m => ({ mine: m.from === 'pluschat',
        kind: m.kind, body: m.body, media: m.media || '', ts: m.ts }));
      let changed = false;
      for (const m of list) {
        if (m.from === peer && !m.readAt) {
          m.readAt = now; m.deliveredAt = m.deliveredAt || now; m.seq = ++db.seq; changed = true;
        }
        if (m.viewOnce && m.from === peer && !m.viewedOnce) {
          m.viewedOnceBy = m.viewedOnceBy || [];
          if (!m.viewedOnceBy.includes('pluschat')) m.viewedOnceBy.push('pluschat');
          m.viewedOnce = true; m.media = ''; m.body = ''; m.thumb = '';
          m.seq = ++db.seq; changed = true;
        }
      }
      if (changed) { save(); wsNotify([peer], 'message'); }
      return send(res, 200, { messages: out });
    }
    if (p === '/api/admin/reply' && req.method === 'POST') {
      const b = await readBody(req, res);
      if (b.__invalidBody) return;
      const to = String(b.phone || ''), text = String(b.body || '').trim();
      if (!text) return send(res, 400, { error: 'اكتب الرد' });
      if (to === 'pluschat' || !db.users[to]) return send(res, 404, { error: 'المستخدم غير موجود' });
      // لو المستخدم حاظر الحساب الرسمي نحترم ده
      if (isBlockedBy(to, 'pluschat')) return send(res, 403, { error: 'المستخدم حاظر الحساب الرسمي' });
      if (db.users[to].adminBlocked) return send(res, 403, { error: 'المستخدم محظور من الإدارة' });
      ensureOfficial();
      const msg = { id: crypto.randomBytes(8).toString('hex'), seq: ++db.seq,
        clientId: 'adm-' + crypto.randomBytes(8).toString('hex'),
        from: 'pluschat', to, groupId: '', kind: 'text', body: text.slice(0, 4000),
        media: '', replyTo: null, forwarded: false, reactions: {}, editedAt: null,
        deletedForAll: false, ts: now, deliveredAt: null, readAt: null, deliveredBy: [],
        readBy: [], extra: '', viewOnce: false, viewedOnce: false, disappearSec: 0,
        expiresAt: null, pollVotes: {} };
      db.messages.push(msg);
      invalidateRelIndex();
      save();
      try { notifyNewMessage(msg, null); } catch (e) { console.error('push notify error:', e && e.message); }
      return send(res, 200, { ok: true });
    }
    // صاحب الحساب نسي كلمة السر: الإدارة بتطلع له كلمة مؤقتة
    // (بعد ما تتأكد إنه هو). محمية بمفتاح الإدارة زي باقي /api/admin.
    if (p === '/api/admin/reset-password' && req.method === 'POST') {
      const b = await readBody(req, res);
      if (b.__invalidBody) return;
      const ph = normPhone(b.phone);
      const user = ph && db.users[ph];
      if (!user) return send(res, 404, { error: 'مفيش حساب بالرقم ده' });
      const password = crypto.randomBytes(9).toString('base64url');
      user.passwordHash = hashPassword(password);
      if (db.passwordResets) delete db.passwordResets[ph];
      revokeTokens(ph, '', 'password-reset');
      loginSucceeded(ph + '|admin');
      save();
      logEvent('password_reset_admin', {});
      return send(res, 200, { name: user.name, phone: ph, password });
    }
    if (p === '/api/admin/users' && req.method === 'GET') {
      const list = Object.values(db.users).map(u => ({ phone: u.phone, name: u.name,
        verified: u.phone === 'pluschat',
        about: u.about || '', createdAt: u.createdAt || 0, lastSeen: u.lastSeen || 0,
        adminBlocked: !!u.adminBlocked }));
      list.sort((a, b) => b.lastSeen - a.lastSeen);
      return send(res, 200, { users: list });
    }
    if (p === '/api/admin/block-user' && req.method === 'POST') {
      const __body1 = await readBody(req, res);
      if (__body1.__invalidBody) return;
      const { phone, blocked } = __body1;
      const u = db.users[normPhone(phone)];
      if (!u) return send(res, 404, { error: 'المستخدم غير موجود' });
      u.adminBlocked = !!blocked;
      save();
      return send(res, 200, { ok: true, phone: u.phone, adminBlocked: u.adminBlocked });
    }
    if (p === '/api/admin/announce' && req.method === 'POST') {
      const __body2 = await readBody(req, res);
      if (__body2.__invalidBody) return;
      const { body } = __body2;
      if (!body || !String(body).trim()) return send(res, 400, { error: 'اكتب نص الإعلان' });
      ensureOfficial();
      let sent = 0;
      for (const u of Object.values(db.users)) {
        if (u.phone === 'pluschat' || u.adminBlocked) continue;
        db.messages.push({ id: crypto.randomBytes(8).toString('hex'), seq: ++db.seq,
          clientId: 'ann-' + crypto.randomBytes(8).toString('hex'),
          from: 'pluschat', to: u.phone, groupId: '', kind: 'text',
          body: String(body).slice(0, 4000), media: '', replyTo: null, forwarded: false,
          reactions: {}, editedAt: null, deletedForAll: false, ts: now,
          deliveredAt: null, readAt: null, deliveredBy: [], readBy: [],
          extra: '', viewOnce: false, viewedOnce: false, disappearSec: 0,
          expiresAt: null, pollVotes: {} });
        sent++;
      }
      invalidateRelIndex();
      save();
      return send(res, 200, { ok: true, sent });
    }
    if (p === '/api/admin/delete-status' && req.method === 'POST') {
      const __body3 = await readBody(req, res);
      if (__body3.__invalidBody) return;
      const { id } = __body3;
      db.statuses = db.statuses.filter(st => st.id !== id);
      save();
      return send(res, 200, { ok: true });
    }
    if (p === '/api/admin/delete-group' && req.method === 'POST') {
      const __body4 = await readBody(req, res);
      if (__body4.__invalidBody) return;
      const { groupId } = __body4;
      delete db.groups[groupId];
      invalidateRelIndex();
      save();
      return send(res, 200, { ok: true });
    }
    // مراجعة البلاغات اللي المستخدمين بعتوها بنفسهم بس
    if (p === '/api/admin/reports' && req.method === 'GET') {
      const list = (db.reports || []).slice(-200).reverse().map(r => ({
        id: r.id, from: r.from, phone: r.phone, reason: r.reason,
        details: r.details || '', ts: r.ts,
        fromName: (db.users[r.from] || {}).name || r.from,
        name: (db.users[r.phone] || {}).name || r.phone,
        adminBlocked: !!(db.users[r.phone] || {}).adminBlocked }));
      return send(res, 200, { reports: list });
    }
    if (p === '/api/admin/reports/resolve' && req.method === 'POST') {
      const __bodyRp = await readBody(req, res);
      if (__bodyRp.__invalidBody) return;
      const before = (db.reports || []).length;
      db.reports = (db.reports || []).filter(r => r.id !== __bodyRp.id);
      save();
      return send(res, 200, { ok: true, removed: before - db.reports.length });
    }
    // وضع الصيانة ومفاتيح الخصائص
    if (p === '/api/admin/settings' && req.method === 'GET') {
      return send(res, 200, { settings: db.settings || {} });
    }
    if (p === '/api/admin/settings' && req.method === 'POST') {
      const __bodySt = await readBody(req, res);
      if (__bodySt.__invalidBody) return;
      db.settings = db.settings || {};
      if (__bodySt.maintenance !== undefined)
        db.settings.maintenance = !!__bodySt.maintenance;
      if (__bodySt.maintenanceMsg !== undefined)
        db.settings.maintenanceMsg =
          String(__bodySt.maintenanceMsg || '').slice(0, 300);
      if (__bodySt.flags && typeof __bodySt.flags === 'object') {
        db.settings.flags = db.settings.flags || {};
        for (const k of ['status', 'calls', 'channels', 'communities',
            'registration'])
          if (__bodySt.flags[k] !== undefined)
            db.settings.flags[k] = !!__bodySt.flags[k];
      }
      save();
      logEvent('admin_settings', {
        maintenance: db.settings.maintenance ? 'on' : 'off' });
      return send(res, 200, { ok: true, settings: db.settings });
    }
    return send(res, 404, { error: 'غير موجود' });
  }


  // ربط جهاز جديد بـQR: البدء والاستطلاع من غير تسجيل (الجهاز الجديد
  // لسه ما عندوش جلسة)، بحد معدل ومهلة ٣ دقايق وسر عشوائي ٣٢ بايت.
  if (p === '/api/account/pair/start' && req.method === 'POST') {
    if (budgetExceeded('pair-start|' + clientIp(req), 1, 20))
      return send(res, 429, { error: 'محاولات ربط كتير. استنى شوية وحاول تاني.' });
    const b = await readBody(req, res);
    if (b.__invalidBody) return;
    pairCleanup();
    if (pairings.size > 2000)
      return send(res, 429, { error: 'السيرفر مشغول دلوقتي. حاول بعد شوية.' });
    const id = crypto.randomBytes(12).toString('hex');
    const secret = crypto.randomBytes(32).toString('hex');
    pairings.set(id, { secretHash: pairHash(secret),
      device: String(b.device || '').slice(0, 80),
      expiresAt: Date.now() + PAIR_TTL_MS, token: '', phone: '', name: '' });
    logEvent('pair_started', {});
    return send(res, 200, { ok: true, pairId: id, secret,
      expiresInSec: Math.floor(PAIR_TTL_MS / 1000) });
  }
  if (p === '/api/account/pair/poll' && req.method === 'POST') {
    if (budgetExceeded('pair-poll|' + clientIp(req), 1, 600))
      return send(res, 429, { error: 'محاولات كتير. استنى شوية.' });
    const b = await readBody(req, res);
    if (b.__invalidBody) return;
    const rec = pairGet(b.pairId, b.secret);
    if (!rec) return send(res, 410,
      { error: 'رمز الربط انتهى أو مش صحيح. اعمل رمز جديد.' });
    if (!rec.token) return send(res, 200, { ok: true, status: 'pending' });
    // التوكن بيطلع مرة واحدة بس وبعدها الرمز بيتمسح نهائيًا
    pairings.delete(String(b.pairId));
    const u = db.users[rec.phone] || {};
    return send(res, 200, { ok: true, status: 'approved',
      token: rec.token, phone: rec.phone,
      user: { phone: rec.phone, name: u.name || rec.name || '',
        username: u.username || '', about: u.about || '',
        photo: u.photo || '' },
      hasPassword: !!u.passwordHash, hasEmail: !!u.email,
      email: u.email || '' });
  }

  const me = authUser(req);
  if (!me) return send(res, 401, { error: 'غير مسجل' });
  if (me.adminBlocked) return send(res, 403, { error: 'حسابك محظور من إدارة بلس شات' });
  const inBackground = req.headers['x-background'] === '1';
  notePresence(me, inBackground);
  const appVer = String(req.headers['x-app-version'] || '').slice(0, 20);
  if (appVer && me.appVersion !== appVer) me.appVersion = appVer;
  recordActiveDay(me);
  // وضع الصيانة ومفاتيح الخصائص (v1.5.8): القراءة والمزامنة شغالة
  // عشان المستخدم يشوف الرسالة، والكتابة للخصائص المقفولة بتتوقف
  {
    const st = db.settings || {};
    const flags = st.flags || {};
    const writePaths = ['/api/messages', '/api/status', '/api/calls/start',
      '/api/channels', '/api/channels/post', '/api/communities'];
    if (req.method === 'POST' && writePaths.includes(p)) {
      if (st.maintenance)
        return send(res, 503, { error: st.maintenanceMsg
          || 'بلس شات في صيانة دلوقتي، جرّب بعد شوية' });
      if (p === '/api/status' && flags.status === false)
        return send(res, 503, { error: 'الحالات مقفولة مؤقتًا' });
      if (p === '/api/calls/start' && flags.calls === false)
        return send(res, 503, { error: 'المكالمات مقفولة مؤقتًا' });
      if ((p === '/api/channels' || p === '/api/channels/post')
          && flags.channels === false)
        return send(res, 503, { error: 'القنوات مقفولة مؤقتًا' });
      if (p === '/api/communities' && flags.communities === false)
        return send(res, 503, { error: 'المجتمعات مقفولة مؤقتًا' });
    }
  }

  if (p === '/api/profile' && req.method === 'POST') {
    const __body5 = await readBody(req, res);
    if (__body5.__invalidBody) return;
    const { name, about, photo, username, privacy, plusBadge } = __body5;
    if (photo !== undefined && String(photo).length > MAX_PHOTO)
      return send(res, 413, { error: 'صورة البروفايل كبيرة أوي' });
    // الفحص قبل أي تعديل عشان الطلب المرفوض ما يغيرش حاجة
    if (name && String(name).slice(0, 60) !== me.name && looksOfficial(name))
      return send(res, 409, { error: 'الاسم ده محجوز للحساب الرسمي' });
    if (username !== undefined) {
      const un = String(username).trim().toLowerCase().replace(/^@/, '');
      if (un && !/^[a-z0-9_]{3,20}$/.test(un))
        return send(res, 400, { error: 'اسم المستخدم: حروف إنجليزي صغيرة وأرقام و_ بس، من ٣ لـ ٢٠' });
      if (un === 'pluschat' && me.phone !== 'pluschat')
        return send(res, 409, { error: 'اسم المستخدم ده محجوز للحساب الرسمي' });
      if (un && Object.values(db.users).some(u => u.phone !== me.phone && u.username === un))
        return send(res, 409, { error: 'اسم المستخدم ده مأخوذ، جرّب غيره' });
      me.username = un;
    }
    if (privacy && typeof privacy === 'object') {
      me.privacy = me.privacy || { lastSeen: 'all', photo: 'all', about: 'all' };
      for (const k of ['lastSeen', 'photo', 'about', 'calls', 'groups', 'broadcast'])
        if (['all', 'contacts', 'none'].includes(privacy[k])) me.privacy[k] = privacy[k];
      for (const k of ['hideOnline', 'freezeLastSeen', 'hideRead', 'hideDelivered',
          'hideTyping', 'hideRecording', 'hideStatusViews', 'hideVoicePlayed',
          'hideReadUntilReply', 'hideOnlineNotify'])
        if (typeof privacy[k] === 'boolean') me.privacy[k] = privacy[k];
      if (me.privacy.freezeLastSeen && !me.frozenLastSeen) me.frozenLastSeen = Date.now();
      if (!me.privacy.freezeLastSeen) me.frozenLastSeen = 0;
    }
    if (name) me.name = String(name).slice(0, 60);
    if (about !== undefined) me.about = String(about).slice(0, 140);
    if (photo !== undefined) me.photo = String(photo);
    if (typeof plusBadge === 'boolean') me.plusBadge = plusBadge;
    save();
    return send(res, 200, { user: pubUser(me, me), privacy: me.privacy });
  }

  if (p.startsWith('/api/username/') && req.method === 'GET') {
    if (budgetExceeded('probe|' + me.phone, 1, 300))
      return send(res, 429, { error: 'بحث كتير في وقت قصير. استنى شوية وحاول تاني.' });
    const un = decodeURIComponent(p.slice('/api/username/'.length)).toLowerCase().replace(/^@/, '');
    const u = Object.values(db.users).find(x => x.username === un);
    // المحظور ما يوصلش لرقم اللي حظره من اسم المستخدم
    if (!u || u.adminBlocked || blockedEither(u.phone, me.phone))
      return send(res, 404, { error: 'مفيش حد باسم المستخدم ده على بلس شات' });
    return send(res, 200, { user: pubUser(u, me) });
  }

  if (p === '/api/account/sessions' && req.method === 'GET') {
    return send(res, 200, { sessions: sessionsOf(me.phone, bearerToken(req)) });
  }

  // موافقة الجهاز المسجل على ربط جهاز جديد مسح رمز QR بتاعه.
  if (p === '/api/account/pair/approve' && req.method === 'POST') {
    if (budgetExceeded('pair-approve|' + me.phone, 1, 30))
      return send(res, 429, { error: 'محاولات ربط كتير. استنى شوية وحاول تاني.' });
    const b = await readBody(req, res);
    if (b.__invalidBody) return;
    const rec = pairGet(b.pairId, b.secret);
    if (!rec) return send(res, 410,
      { error: 'رمز الربط انتهى أو مش صحيح. خلي الجهاز التاني يعمل رمز جديد وامسحه تاني.' });
    if (rec.token) return send(res, 409, { error: 'الرمز ده اتوافق عليه قبل كده.' });
    rec.token = issueToken(me.phone, rec.device || 'جهاز مرتبط');
    rec.phone = me.phone;
    rec.name = me.name || '';
    rec.expiresAt = Date.now() + 60 * 1000; // دقيقة للجهاز الجديد يستلم جلسته
    save();
    logEvent('pair_approved', {});
    return send(res, 200, { ok: true, device: rec.device || 'جهاز مرتبط',
      sessions: sessionsOf(me.phone, bearerToken(req)) });
  }


  // تسجيل توكن FCM للجلسة الحالية + مزامنة إعدادات الإشعارات
  if (p === '/api/account/fcm-token' && req.method === 'POST') {
    const b = await readBody(req, res);
    if (b.__invalidBody) return;
    const cur = bearerToken(req);
    let entry = db.tokens[tokenKey(cur)];
    if (typeof entry === 'string') {
      entry = { phone: entry, device: '', createdAt: Date.now(),
        lastSeenAt: Date.now(), expiresAt: Date.now() + TOKEN_TTL };
      db.tokens[tokenKey(cur)] = entry;
    }
    if (b.fcmToken !== undefined) {
      const ft = String(b.fcmToken || '').slice(0, 512);
      if (ft) {
        // حسابين على نفس الجهاز بيشاركوا نفس توكن FCM (التوكن للجهاز/
        // التطبيق مش للحساب): التوكن يفضل على جلسات الحسابات التانية
        // عشان إشعارات الحساب غير النشط توصل، وpayload فيه to برقم
        // المستلم عشان التطبيق يميّز الحساب المقصود. بنشيله بس من
        // جلسات نفس الحساب التانية (نفس الجهاز سجّل دخول من جديد)
        // عشان ما يجيش إشعار مكرر لنفس الجهاز والحساب.
        for (const tok of Object.keys(db.tokens)) {
          const e = db.tokens[tok];
          if (tok !== tokenKey(cur) && e && typeof e === 'object'
              && e.phone === me.phone && e.fcmToken === ft)
            delete e.fcmToken;
        }
        entry.fcmToken = ft;
      } else delete entry.fcmToken;
    }
    if (b.notif && typeof b.notif === 'object') {
      const np = me.notifPrefs || (me.notifPrefs =
        { enabled: true, dnd: false, hidePreview: false, statusNew: false, online: false, onlineContacts: [], statusContacts: [], muted: [] });
      if (typeof b.notif.enabled === 'boolean') np.enabled = b.notif.enabled;
      if (typeof b.notif.dnd === 'boolean') np.dnd = b.notif.dnd;
      if (typeof b.notif.hidePreview === 'boolean') np.hidePreview = b.notif.hidePreview;
      if (typeof b.notif.statusNew === 'boolean') np.statusNew = b.notif.statusNew;
      if (typeof b.notif.online === 'boolean') np.online = b.notif.online;
      for (const k of ['onlineContacts', 'statusContacts'])
        if (Array.isArray(b.notif[k]))
          np[k] = [...new Set(b.notif[k]
            .filter(x => typeof x === 'string').map(normPhone)
            .filter(x => x && x !== me.phone))].slice(0, 500);
      if (Array.isArray(b.notif.muted))
        np.muted = b.notif.muted.filter(x => typeof x === 'string')
          .map(x => x.startsWith('g:') ? x.slice(0, 80) : normPhone(x))
          .filter(Boolean).slice(0, 500);
    }
    save();
    return send(res, 200, { ok: true, push: fcm.enabled });
  }

  if (p === '/api/account/sessions/revoke' && req.method === 'POST') {
    const b = await readBody(req, res);
    if (b.__invalidBody) return;
    const cur = bearerToken(req);
    let revoked = 0;
    const revokedEntries = [];
    if (b.allExceptCurrent === true) {
      for (const tok of Object.keys(db.tokens)) {
        const e = db.tokens[tok];
        const ph = typeof e === 'string' ? e : e.phone;
        if (ph === me.phone && tok !== tokenKey(cur)) {
          delete db.tokens[tok]; revoked++;
          if (e && typeof e === 'object') revokedEntries.push(e);
        }
      }
    } else if (b.sessionId) {
      let found = null;
      for (const tok of Object.keys(db.tokens)) {
        const e = db.tokens[tok];
        const ph = typeof e === 'string' ? e : e.phone;
        if (ph === me.phone && sessionIdOf(tok) === b.sessionId) found = tok;
      }
      if (!found) return send(res, 404, { error: 'الجلسة دي مش موجودة' });
      if (found === tokenKey(cur))
        return send(res, 400, { error: 'دي جلسة الجهاز ده، سجّل خروج من التطبيق نفسه' });
      const foundEntry = db.tokens[found];
      delete db.tokens[found]; revoked = 1;
      if (foundEntry && typeof foundEntry === 'object') revokedEntries.push(foundEntry);
    } else return send(res, 400, { error: 'حدد الجلسة اللي عايز تفصلها' });
    removeE2eeDevicesForRevoked(me.phone, revokedEntries);
    logEvent('session_revoked', { count: revoked,
      scope: b.allExceptCurrent === true ? 'all_except_current' : 'single' });
    save();
    return send(res, 200, { ok: true, revoked,
      sessions: sessionsOf(me.phone, cur) });
  }

  if (p === '/api/account/password-status' && req.method === 'GET') {
    return send(res, 200, { hasPassword: !!me.passwordHash,
      twoStep: !!me.twoStepPinHash,
      hasEmail: !!me.email, email: me.email || '',
      emailMasked: maskEmail(me.email || '') });
  }

  // إضافة/تغيير إيميل الاسترجاع لحساب موجود (الحسابات القديمة اللي
  // اتعملت قبل الإيميل الإجباري، أو تغيير الإيميل). بكلمة السر
  // الحالية، والإيميل فريد بين الحسابات زي التسجيل بالظبط.
  if (p === '/api/account/email' && req.method === 'POST') {
    const b = await readBody(req, res);
    if (b.__invalidBody) return;
    if (!me.passwordHash)
      return send(res, 400, { error: 'عيّن كلمة سر الأول' });
    const attemptKey = me.phone + '|' + clientIp(req);
    if (loginLockActive(req, attemptKey))
      return send(res, 429, { error: 'محاولات كتير غلط. استنى ١٥ دقيقة وحاول تاني.' });
    if (!b.currentPassword
        || !verifyPassword(String(b.currentPassword), me.passwordHash)) {
      if (b.currentPassword) recordLoginFailure(req, attemptKey);
      return send(res, 401, { error: 'اكتب كلمة السر الحالية صح' });
    }
    loginSucceeded(attemptKey);
    const em = normEmail(b.email);
    if (!validEmail(em))
      return send(res, 400, { error: 'اكتب إيميل صحيح' });
    const owner = emailOwner(em);
    if (owner && owner.phone !== me.phone)
      return send(res, 409, { error: 'الإيميل ده مسجل على حساب تاني في بلس شات' });
    me.email = em;
    save();
    return send(res, 200, { ok: true, hasEmail: true, email: em,
      emailMasked: maskEmail(em) });
  }

  // تحقق بخطوتين: تعيين/تغيير/إلغاء PIN بكلمة السر الحالية
  if (p === '/api/account/two-step' && req.method === 'POST') {
    const b = await readBody(req, res);
    if (b.__invalidBody) return;
    if (!me.passwordHash)
      return send(res, 400, { error: 'عيّن كلمة سر الأول' });
    const attemptKey = me.phone + '|' + clientIp(req);
    if (loginLockActive(req, attemptKey))
      return send(res, 429, { error: 'محاولات كتير غلط. استنى ١٥ دقيقة وحاول تاني.' });
    if (!b.currentPassword
        || !verifyPassword(String(b.currentPassword), me.passwordHash)) {
      if (b.currentPassword) recordLoginFailure(req, attemptKey);
      return send(res, 401, { error: 'اكتب كلمة السر الحالية صح' });
    }
    loginSucceeded(attemptKey);
    if (!b.pin) { // إلغاء
      delete me.twoStepPinHash;
      save();
      return send(res, 200, { ok: true, twoStep: false });
    }
    if (!/^\d{6}$/.test(String(b.pin)))
      return send(res, 400, { error: 'رمز التحقق لازم ٦ أرقام' });
    me.twoStepPinHash = hashPassword(String(b.pin));
    save();
    return send(res, 200, { ok: true, twoStep: true });
  }

  if (p === '/api/account/set-password' && req.method === 'POST') {
    const b = await readBody(req, res);
    if (b.__invalidBody) return;
    if (b.__invalidBody) return;
    if (me.passwordHash)
      return send(res, 409, { error: 'عندك كلمة سر أصلاً، استخدم تغيير كلمة السر' });
    if (!validNewPassword(b.newPassword))
      return send(res, 400, { error: 'اكتب كلمة سر من ٨ لـ ٢٥٦ حرف أو رقم' });
    me.passwordHash = hashPassword(String(b.newPassword));
    const cur = (req.headers['authorization'] || '').replace(/^Bearer\s+/i, '');
    revokeTokens(me.phone, cur, 'password');
    save();
    return send(res, 200, { ok: true, hasPassword: true });
  }

  if (p === '/api/account/change-password' && req.method === 'POST') {
    const b = await readBody(req, res);
    if (b.__invalidBody) return;
    if (b.__invalidBody) return;
    if (!validNewPassword(b.newPassword))
      return send(res, 400, { error: 'اكتب كلمة سر جديدة من ٨ لـ ٢٥٦ حرف أو رقم' });
    const attemptKey = me.phone + '|' + clientIp(req);
    if (loginLockActive(req, attemptKey))
      return send(res, 429, { error: 'محاولات كتير غلط. استنى ١٥ دقيقة وحاول تاني.' });
    if (me.passwordHash && !b.currentPassword)
      return send(res, 401, { error: 'اكتب كلمة السر الحالية' });
    if (me.passwordHash
        && !verifyPassword(String(b.currentPassword), me.passwordHash)) {
      recordLoginFailure(req, attemptKey);
      return send(res, 401, { error: 'كلمة السر الحالية غلط' });
    }
    loginSucceeded(attemptKey);
    me.passwordHash = hashPassword(String(b.newPassword));
    const cur = (req.headers['authorization'] || '').replace(/^Bearer\s+/i, '');
    revokeTokens(me.phone, cur, 'password');
    save();
    return send(res, 200, { ok: true, hasPassword: true });
  }

  if (p === '/api/account/change-number' && req.method === 'POST') {
    const cnBody = await readBody(req, res);
    if (cnBody.__invalidBody) return;
    if (!me.passwordHash)
      return send(res, 403, { needsPassword: true,
        error: 'عيّن كلمة سر لحسابك الأول من جهازك المسجل، وبعدها غيّر الرقم' });
    const cnAttemptKey = me.phone + '|' + clientIp(req);
    if (loginLockActive(req, cnAttemptKey))
      return send(res, 429, { error: 'محاولات كتير غلط. استنى ١٥ دقيقة وحاول تاني.' });
    if (!cnBody.currentPassword
        || !verifyPassword(String(cnBody.currentPassword), me.passwordHash)) {
      if (cnBody.currentPassword) recordLoginFailure(req, cnAttemptKey);
      return send(res, 401, { error: 'اكتب كلمة سر حسابك عشان تغيّر الرقم' });
    }
    loginSucceeded(cnAttemptKey);
    const np = normPhone(cnBody.newPhone);
    if (!np || np.length < 7) return send(res, 400, { error: 'رقم هاتف غير صحيح' });
    if (np === me.phone) return send(res, 400, { error: 'ده رقمك الحالي أصلاً' });
    if (db.users[np]) return send(res, 409, { error: 'الرقم الجديد مسجل على بلس شات أصلاً' });
    const old = me.phone;
    const cv = ph => ph === old ? np : ph;
    delete db.users[old];
    me.phone = np;
    me.blocked = (me.blocked || []).map(cv);
    db.users[np] = me;
    for (const tok of Object.keys(db.tokens)) {
      const e = db.tokens[tok];
      if (typeof e === 'string') db.tokens[tok] = cv(e); else e.phone = cv(e.phone);
    }
    for (const u of Object.values(db.users)) {
      u.blocked = (u.blocked || []).map(cv);
      if (Array.isArray(u.syncedContacts))
        u.syncedContacts = u.syncedContacts.map(cv);
    }
    for (const m of db.messages) { m.from = cv(m.from); if (m.to) m.to = cv(m.to);
      m.deliveredBy = (m.deliveredBy || []).map(cv); m.readBy = (m.readBy || []).map(cv);
      m.viewedOnceBy = (m.viewedOnceBy || []).map(cv);
      if (m.reactions) { const r = {}; for (const [k, v] of Object.entries(m.reactions)) r[cv(k)] = v; m.reactions = r; }
      if (m.pollVotes) { const r = {}; for (const [k, v] of Object.entries(m.pollVotes)) r[cv(k)] = v; m.pollVotes = r; } }
    for (const g of Object.values(db.groups)) { g.admin = cv(g.admin);
      g.members = g.members.map(cv); g.admins = (g.admins || [g.admin]).map(cv); }
    for (const ch of Object.values(db.channels)) { ch.owner = cv(ch.owner);
      ch.followers = (ch.followers || []).map(cv); }
    for (const cm of Object.values(db.communities)) { cm.owner = cv(cm.owner);
      cm.members = (cm.members || []).map(cv); }
    for (const s of db.statuses) { s.phone = cv(s.phone); normalizeStatus(s);
      s.viewers = s.viewers.map(v => ({ phone: cv(v.phone), ts: v.ts }));
      s.reactions = s.reactions.map(r => ({ phone: cv(r.phone), emoji: r.emoji }));
      s.mentions = s.mentions.map(cv);
      if (s.repostOf) s.repostOf.phone = cv(s.repostOf.phone);
      s.exceptPhones = (s.exceptPhones || []).map(cv); }
    for (const c of (db.calls || [])) { c.from = cv(c.from); c.to = cv(c.to); }
    if (db.passwordResets[old]) {
      db.passwordResets[np] = db.passwordResets[old];
      delete db.passwordResets[old];
    }
    // توقيع signed prekey مربوط برقم الحساب، فحزمة الرقم القديم ما
    // تتنقلش للجديد؛ الجهاز يسجل حزمة جديدة بعد تغيير الرقم.
    removeE2eeUser(old);
    invalidateRelIndex();
    save();
    return send(res, 200, { ok: true, phone: np, user: pubUser(me, me) });
  }

  if (p === '/api/account/delete' && req.method === 'POST') {
    const delBody = await readBody(req, res);
    if (delBody.__invalidBody) return;
    if (!me.passwordHash)
      return send(res, 403, { needsPassword: true,
        error: 'عيّن كلمة سر لحسابك الأول من جهازك المسجل، وبعدها احذف الحساب' });
    const delAttemptKey = me.phone + '|' + clientIp(req);
    if (loginLockActive(req, delAttemptKey))
      return send(res, 429, { error: 'محاولات كتير غلط. استنى ١٥ دقيقة وحاول تاني.' });
    if (!delBody.currentPassword
        || !verifyPassword(String(delBody.currentPassword), me.passwordHash)) {
      if (delBody.currentPassword) recordLoginFailure(req, delAttemptKey);
      return send(res, 401, { error: 'اكتب كلمة سر حسابك عشان تحذفه' });
    }
    loginSucceeded(delAttemptKey);
    const ph = me.phone;
    removeE2eeUser(ph);
    delete db.passwordResets[ph];
    // مسح سجل المستخدم بيمسح معاه مكتبة ملصقاته (stickerLib عليه)
    delete db.users[ph];
    for (const tok of Object.keys(db.tokens)) {
      const e = db.tokens[tok];
      if ((typeof e === 'string' ? e : e.phone) === ph) delete db.tokens[tok];
    }
    db.statuses = db.statuses.filter(s => s.phone !== ph);
    // قائمة جهات الاتصال المتزامنة تتمسح مع الحساب، ورقمه يتشال
    // من قوائم غيره كمان
    for (const u of Object.values(db.users))
      if (Array.isArray(u.syncedContacts))
        u.syncedContacts = u.syncedContacts.filter(x => x !== ph);
    for (const id of Object.keys(db.channels)) if (db.channels[id].owner === ph) delete db.channels[id];
    db.channelPosts = db.channelPosts.filter(x => db.channels[x.channelId]);
    for (const g of Object.values(db.groups)) {
      g.members = g.members.filter(x => x !== ph);
      g.admins = (g.admins || []).filter(x => x !== ph);
    }
    invalidateRelIndex();
    save();
    return send(res, 200, { ok: true });
  }

  if (p === '/api/presence' && req.method === 'POST') {
    const __body6 = await readBody(req, res);
    if (__body6.__invalidBody) return;
    const { typingTo } = __body6;
    let tt = typingTo ? String(typingTo) : '';
    if (me.privacy && me.privacy.hideTyping && !tt.startsWith('rec:')) tt = '';
    if (me.privacy && me.privacy.hideRecording && tt.startsWith('rec:')) tt = '';
    me.typingTo = tt;
    me.typingAt = Date.now();
    if (tt) {
      const target = tt.replace(/^rec:/, '');
      if (!isBlockedBy(target, me.phone)) wsNotify([target], 'typing');
    }
    if (!(me.privacy && me.privacy.hideOnline)) notePresence(me, req.headers['x-background'] === '1');
    return send(res, 200, { ok: true });
  }

  if (p === '/api/block' && req.method === 'POST') {
    const __body7 = await readBody(req, res);
    if (__body7.__invalidBody) return;
    const { phone, blocked } = __body7;
    const ph = normPhone(phone);
    me.blocked = me.blocked || [];
    if (blocked && !me.blocked.includes(ph)) me.blocked.push(ph);
    if (!blocked) me.blocked = me.blocked.filter(x => x !== ph);
    save();
    return send(res, 200, { ok: true, blocked: me.blocked });
  }

  // إبلاغ عن مستخدم (v1.5.8): سبب من قائمة مغلقة + تفاصيل اختيارية
  // قصيرة، من غير محتوى رسائل. بيتحفظ للإدارة بس وبحد أقصى ومعدل
  // محدود، والإبلاغ ما بيحظرش لوحده — الحظر اختيار المستخدم في التطبيق.
  if (p === '/api/report' && req.method === 'POST') {
    const __bodyR = await readBody(req, res);
    if (__bodyR.__invalidBody) return;
    const ph = normPhone(__bodyR.phone);
    const reasons = ['spam', 'harassment', 'scam', 'inappropriate', 'other'];
    const reason = reasons.includes(__bodyR.reason) ? __bodyR.reason : 'other';
    if (!ph || ph === me.phone || ph === 'pluschat' || !db.users[ph])
      return send(res, 400, { error: 'مش قادر تبلغ عن المستخدم ده' });
    if (budgetExceeded('report|' + me.phone, 1, 10))
      return send(res, 429, { error: 'بلاغات كتير في وقت قصير. استنى شوية وحاول تاني.' });
    db.reports = Array.isArray(db.reports) ? db.reports : [];
    db.reports.push({ id: crypto.randomBytes(8).toString('hex'),
      from: me.phone, phone: ph, reason,
      details: String(__bodyR.details || '').slice(0, 500), ts: Date.now() });
    if (db.reports.length > 1000) db.reports = db.reports.slice(-1000);
    save();
    logEvent('user_reported', { reason });
    return send(res, 200, { ok: true });
  }

  // بحث جهات الاتصال: المستخدم بيبعت أرقام عنده أصلاً، وبنرجع مين مسجل بس
  // (من غير تخزين قائمة جهات الاتصال). لازم تسجيل دخول، وبحد أقصى ٥٠٠ رقم.
  if (p === '/api/contacts/lookup' && req.method === 'POST') {
    const __body8 = await readBody(req, res);
    if (__body8.__invalidBody) return;
    const { phones } = __body8;
    if (!Array.isArray(phones)) return send(res, 400, { error: 'phones لازم تكون قائمة' });
    if (budgetExceeded('lookup|' + me.phone,
        Math.min(phones.length, 500), 30000))
      return send(res, 429, { error: 'بحث جهات اتصال كتير في وقت قصير. استنى شوية وحاول تاني.' });
    const seen = new Set();
    const results = [];
    for (const raw of phones.slice(0, 500)) {
      const ph = normPhone(raw);
      if (!ph || ph.length < 7 || seen.has(ph)) continue;
      seen.add(ph);
      const u = db.users[ph];
      const blockedLk = u && ph !== me.phone && blockedEither(ph, me.phone);
      results.push(u && !u.adminBlocked
        ? { phone: ph, registered: true,
          name: blockedLk ? '' : u.name,
          username: blockedLk ? '' : (u.username || ''),
          about: (!blockedLk && canSee(me, u, 'about')) ? (u.about || '') : '',
          photo: (!blockedLk && canSee(me, u, 'photo')) ? (u.photo || '') : '' }
        : { phone: ph, registered: false });
    }
    return send(res, 200, { results });
  }


  // مزامنة جهات الاتصال (اختيارية، بموافقة صريحة): التطبيق بيبعت
  // أرقام جهات اتصاله المسجلة على بلس شات بس بعد ما المستخدم يوافق
  // جوه التطبيق، والسيرفر بيخزن المسجلين بس (أي رقم مش مسجل بيترمي
  // ومش بيتخزن). الغرض الوحيد: حالة «الكل» تظهر للمحفوظين عند بعض
  // حتى لو لسه ما اتكلموش. القائمة مش بتظهر لأي حد (pubUser مش
  // بيطلعها)، والإلغاء بيمسحها فورًا، وحذف الحساب بيمسحها معاه.
  // ملحوظة: الأرقام بتتخزن كنص عادي في قاعدة البيانات — بصمة
  // SHA-256 لوحدها مش حماية حقيقية لأرقام موبايل سهلة التخمين،
  // فالحماية هنا هي الموافقة + تقليل البيانات + حد المعدل + المسح.
  if (p === '/api/contacts/sync' && req.method === 'POST') {
    const syncBody = await readBody(req, res);
    if (syncBody.__invalidBody) return;
    if (syncBody.consent !== true)
      return send(res, 400, { error: 'لازم موافقة صريحة على مزامنة جهات الاتصال' });
    if (!Array.isArray(syncBody.phones))
      return send(res, 400, { error: 'phones لازم تكون قائمة' });
    if (syncBody.phones.length > 5000)
      return send(res, 400, { error: 'جهات اتصال كتير أوي في مرة واحدة' });
    // حد معدل الرفع: ٦ مزامنات في الساعة و٢٠٠٠٠ رقم في الساعة لكل
    // حساب — ضد حصاد الأرقام، ومش بيضايق مزامنة حقيقية.
    if (budgetExceeded('csyncReq|' + me.phone, 1, 6)
        || budgetExceeded('csync|' + me.phone,
            Math.max(syncBody.phones.length, 1), 20000))
      return send(res, 429, { error: 'مزامنة جهات اتصال كتير في وقت قصير. استنى شوية وحاول تاني.' });
    const seenSync = new Set();
    const registeredOnly = [];
    for (const raw of syncBody.phones) {
      const ph = normPhone(raw);
      if (!ph || ph === me.phone || seenSync.has(ph)) continue;
      seenSync.add(ph);
      const u = db.users[ph];
      if (u && !u.adminBlocked) registeredOnly.push(ph);
    }
    me.syncedContacts = registeredOnly;
    me.syncedContactsAt = Date.now();
    invalidateRelIndex();
    save();
    return send(res, 200, { ok: true, enabled: true,
      stored: registeredOnly.length, updatedAt: me.syncedContactsAt });
  }
  if (p === '/api/contacts/sync' && req.method === 'DELETE') {
    delete me.syncedContacts;
    delete me.syncedContactsAt;
    invalidateRelIndex();
    save();
    return send(res, 200, { ok: true, enabled: false, stored: 0 });
  }
  if (p === '/api/contacts/sync' && req.method === 'GET') {
    return send(res, 200, { ok: true,
      enabled: Array.isArray(me.syncedContacts),
      stored: Array.isArray(me.syncedContacts) ? me.syncedContacts.length : 0,
      updatedAt: me.syncedContactsAt || 0 });
  }

  // مكتبة ملصقات صاحب الحساب (مزامنة بعد تسجيل الخروج/تغيير
  // الجهاز): GET بيرجع مكتبته هو بس، وPUT بيستبدلها كلها بعد تحقق
  // صارم (validateStickerLib) — الرفض ما بيلمسش المتخزنة. حد معدل
  // بالساعة لكل حساب زي باقي المزامنات.
  if (p === '/api/stickers/library' && req.method === 'GET') {
    if (budgetExceeded('stickerLibGet|' + me.phone, 1,
        STICKER_LIB_GET_PER_HOUR))
      return send(res, 429, { error: 'طلبات مكتبة ملصقات كتير في وقت قصير. استنى شوية وحاول تاني.' });
    return send(res, 200, pubStickerLib(me));
  }
  if (p === '/api/stickers/library' && req.method === 'PUT') {
    const libBody = await readBody(req, res, MAX_STICKER_LIB_BODY);
    if (libBody.__invalidBody) return;
    if (budgetExceeded('stickerLibPut|' + me.phone, 1,
        STICKER_LIB_PUT_PER_HOUR))
      return send(res, 429, { error: 'حفظ مكتبة ملصقات كتير في وقت قصير. استنى شوية وحاول تاني.' });
    const checked = validateStickerLib(libBody);
    if (checked.error) return send(res, 400, { error: checked.error });
    me.stickerLib = { items: checked.lib.items,
      favorites: checked.lib.favorites,
      deletedIds: checked.lib.deletedIds, updatedAt: Date.now() };
    save();
    return send(res, 200, { ok: true, count: checked.lib.items.length });
  }

  if (p.startsWith('/api/users/') && req.method === 'GET') {
    if (budgetExceeded('probe|' + me.phone, 1, 300))
      return send(res, 429, { error: 'بحث كتير في وقت قصير. استنى شوية وحاول تاني.' });
    const ph = normPhone(decodeURIComponent(p.slice('/api/users/'.length)));
    const u = db.users[ph];
    if (!u || u.adminBlocked)
      return send(res, 404, { error: 'المستخدم غير موجود على بلس شات بعد' });
    return send(res, 200, { user: pubUser(u, me) });
  }

  if (p === '/api/online' && req.method === 'GET') {
    const now = Date.now();
    const related = relatedPhones(me.phone);
    const list = Object.values(db.users)
      .filter(u => related.has(u.phone) && !u.adminBlocked
        && !isBlockedBy(u.phone, me.phone) && !isBlockedBy(me.phone, u.phone)
        && now - (u.lastSeen || 0) < 2 * 60 * 1000
        && canSee(me, u, 'lastSeen')
        && !(u.privacy && (u.privacy.hideOnline || u.privacy.freezeLastSeen)))
      .map(u => pubUser(u, me));
    return send(res, 200, { online: list });
  }

  // ---------- المجموعات ----------
  if (p === '/api/groups' && req.method === 'POST') {
    const __body9 = await readBody(req, res);
    if (__body9.__invalidBody) return;
    const { name, members, description } = __body9;
    if (!name || !String(name).trim()) return send(res, 400, { error: 'اكتب اسم المجموعة' });
    const mem = [me.phone];
    let skippedMembers = 0;
    for (const m of (members || [])) {
      const ph = normPhone(m);
      if (ph && db.users[ph] && !mem.includes(ph)) {
        if (!canSee(me, db.users[ph], 'groups')) { skippedMembers++; continue; }
        mem.push(ph);
      }
    }
    if (mem.length < 2) return send(res, 400, { error: skippedMembers
      ? 'الناس دي قافلة إضافتها للمجموعات من الخصوصية'
      : 'ضيف عضو واحد على الأقل مسجل على بلس شات' });
    const g = { id: 'g' + crypto.randomBytes(8).toString('hex'), name: String(name).slice(0, 80),
      admin: me.phone, members: mem, createdAt: Date.now(),
      description: String(description || '').slice(0, 500), photo: '',
      admins: [me.phone], communityId: '', memberSince: {},
      adminsOnly: false, inviteCode: crypto.randomBytes(9).toString('hex') };
    for (const ph of mem) g.memberSince[ph] = g.createdAt;
    db.groups[g.id] = g;
    invalidateRelIndex();
    save();
    return send(res, 200, { group: pubGroup(g), skippedMembers });
  }
  if (p === '/api/groups/add' && req.method === 'POST') {
    const __body10 = await readBody(req, res);
    if (__body10.__invalidBody) return;
    const { groupId, phone } = __body10;
    const g = db.groups[groupId];
    if (!g || !g.members.includes(me.phone)) return send(res, 404, { error: 'المجموعة غير موجودة' });
    if (!isGroupAdmin(g, me.phone))
      return send(res, 403, { error: 'لازم تكون مشرف في المجموعة عشان تضيف عضو' });
    const ph = normPhone(phone);
    if (!db.users[ph]) return send(res, 404, { error: 'العضو غير مسجل على بلس شات بعد' });
    if (isBlockedBy(ph, me.phone) || isBlockedBy(me.phone, ph)
        || isBlockedBy(g.admin, ph))
      return send(res, 403, { error: 'مش قادر تضيف العضو ده' });
    if (!g.members.includes(ph) && !canSee(me, db.users[ph], 'groups'))
      return send(res, 403, { error: 'المستخدم قافل إضافته للمجموعات من الخصوصية' });
    if (!g.members.includes(ph)) {
      g.members.push(ph);
      g.memberSince = g.memberSince || {};
      g.memberSince[ph] = Date.now();
      invalidateRelIndex();
    }
    save();
    return send(res, 200, { group: pubGroup(g) });
  }
  if (p === '/api/groups/leave' && req.method === 'POST') {
    const __body11 = await readBody(req, res);
    if (__body11.__invalidBody) return;
    const { groupId } = __body11;
    const g = db.groups[groupId];
    if (g) { g.members = g.members.filter(x => x !== me.phone);
      invalidateRelIndex(); save(); }
    return send(res, 200, { ok: true });
  }


  // انضمام برابط/كود دعوة المجموعة
  if (p === '/api/groups/join' && req.method === 'POST') {
    const b = await readBody(req, res);
    if (b.__invalidBody) return;
    const code = String(b.inviteCode || '').trim().toLowerCase();
    const g = code.length >= 12
      ? Object.values(db.groups).find(x => x.inviteCode === code) : null;
    if (!g || isBlockedBy(g.admin, me.phone))
      return send(res, 404, { error: 'رابط الدعوة مش صالح أو اتلغى' });
    if (!g.members.includes(me.phone)) {
      g.members.push(me.phone);
      g.memberSince = g.memberSince || {};
      g.memberSince[me.phone] = Date.now();
      invalidateRelIndex();
      save();
      wsNotify(g.members.filter(ph => ph !== me.phone), 'group');
    }
    return send(res, 200, { group: pubGroup(g) });
  }

  if (p === '/api/groups/update' && req.method === 'POST') {
    const b = await readBody(req, res);
    if (b.__invalidBody) return;
    const g = db.groups[b.groupId];
    if (!g || !g.members.includes(me.phone)) return send(res, 404, { error: 'المجموعة غير موجودة' });
    const adminFields = ['name', 'description', 'photo', 'addAdmin', 'removeAdmin', 'removeMember', 'adminsOnly', 'resetInvite'];
    if (adminFields.some(f => b[f] !== undefined) && !isGroupAdmin(g, me.phone))
      return send(res, 403, { error: 'لازم تكون مشرف في المجموعة' });
    g.admins = (g.admins && g.admins.length) ? g.admins : [g.admin];
    if (b.removeMember !== undefined && normPhone(b.removeMember) === g.admin)
      return send(res, 403, { error: 'مش ممكن إزالة منشئ المجموعة' });
    if (b.removeAdmin !== undefined && normPhone(b.removeAdmin) === g.admin)
      return send(res, 403, { error: 'مش ممكن إزالة إشراف منشئ المجموعة' });
    if (b.addAdmin !== undefined) {
      const addPh = normPhone(b.addAdmin);
      if (db.users[addPh] && !g.members.includes(addPh)
          && !canSee(me, db.users[addPh], 'groups'))
        return send(res, 403, { error: 'المستخدم قافل إضافته للمجموعات من الخصوصية' });
    }
    if (b.name !== undefined && String(b.name).trim()) g.name = String(b.name).slice(0, 80);
    if (b.description !== undefined) g.description = String(b.description).slice(0, 500);
    if (b.photo !== undefined) g.photo = String(b.photo);
    if (b.addAdmin !== undefined) {
      const ph = normPhone(b.addAdmin);
      if (!db.users[ph]) return send(res, 404, { error: 'العضو غير مسجل على بلس شات بعد' });
      if (!g.members.includes(ph)) {
        g.members.push(ph);
        g.memberSince = g.memberSince || {};
        g.memberSince[ph] = Date.now();
      }
      if (!g.admins.includes(ph)) g.admins.push(ph);
    }
    if (b.removeAdmin !== undefined) {
      const ph = normPhone(b.removeAdmin);
      g.admins = g.admins.filter(x => x !== ph);
    }
    if (b.removeMember !== undefined) {
      const ph = normPhone(b.removeMember);
      g.members = g.members.filter(x => x !== ph);
      g.admins = g.admins.filter(x => x !== ph);
    }
    if (b.adminsOnly !== undefined) g.adminsOnly = !!b.adminsOnly;
    if (b.resetInvite) g.inviteCode = crypto.randomBytes(9).toString('hex');
    if (!g.inviteCode) g.inviteCode = crypto.randomBytes(9).toString('hex');
    if (b.addAdmin !== undefined || b.removeMember !== undefined)
      invalidateRelIndex();
    save();
    wsNotify(g.members.filter(ph => ph !== me.phone), 'group');
    return send(res, 200, { group: pubGroup(g) });
  }

  // ---------- القنوات ----------

  if (p === '/api/channels' && req.method === 'POST') {
    const __body12 = await readBody(req, res);
    if (__body12.__invalidBody) return;
    const { name, description, photo } = __body12;
    if (!name || !String(name).trim()) return send(res, 400, { error: 'اكتب اسم القناة' });
    if (photo && String(photo).length > 700000)
      return send(res, 413, { error: 'صورة القناة كبيرة أوي' });
    const ch = { id: 'ch' + crypto.randomBytes(8).toString('hex'),
      name: String(name).trim().slice(0, 80),
      description: String(description || '').slice(0, 500),
      photo: photo ? String(photo) : '', owner: me.phone, followers: [me.phone],
      mutedBy: [], createdAt: Date.now() };
    db.channels[ch.id] = ch;
    save();
    return send(res, 200, { channel: channelSummary(ch, me.phone) });
  }
  if (p === '/api/channels' && req.method === 'GET') {
    const list = Object.values(db.channels)
      .filter(ch => ch.owner === me.phone || !isBlockedBy(ch.owner, me.phone))
      .map(ch => channelSummary(ch, me.phone));
    list.sort((a, b) => b.createdAt - a.createdAt);
    return send(res, 200, { channels: list });
  }
  if (p === '/api/channels/follow' && req.method === 'POST') {
    const __body13 = await readBody(req, res);
    if (__body13.__invalidBody) return;
    const { channelId, follow } = __body13;
    const ch = db.channels[channelId];
    if (!ch) return send(res, 404, { error: 'القناة غير موجودة' });
    ch.followers = ch.followers || [];
    if (!follow && ch.owner === me.phone)
      return send(res, 400, { error: 'صاحب القناة مايقدرش يلغي متابعة قناته، احذف القناة لو عايز' });
    if (follow && !ch.followers.includes(me.phone)) ch.followers.push(me.phone);
    if (!follow) {
      ch.followers = ch.followers.filter(x => x !== me.phone);
      ch.mutedBy = (ch.mutedBy || []).filter(x => x !== me.phone);
    }
    save();
    return send(res, 200, { channel: channelSummary(ch, me.phone) });
  }
  if (p === '/api/channels/post' && req.method === 'POST') {
    const __body14 = await readBody(req, res);
    if (__body14.__invalidBody) return;
    const { channelId, body, media } = __body14;
    const ch = db.channels[channelId];
    if (!ch) return send(res, 404, { error: 'القناة غير موجودة' });
    if (ch.owner !== me.phone) return send(res, 403, { error: 'صاحب القناة بس يقدر ينشر' });
    if (media && String(media).length > MAX_MEDIA) return send(res, 413, { error: 'الملف كبير أوي' });
    if (!body && !media) return send(res, 400, { error: 'اكتب منشور أو اختار صورة' });
    const post = { id: crypto.randomBytes(8).toString('hex'), channelId: ch.id,
      body: String(body || '').slice(0, 4000), media: media ? String(media) : '',
      kind: media ? 'image' : 'text', ts: Date.now(), reactions: {} };
    db.channelPosts.push(post);
    save();
    wsNotify((ch.followers || []).filter(ph => ph !== me.phone), 'channel');
    return send(res, 200, { post: pubChannelPost(post, me.phone) });
  }
  if (p === '/api/channels/posts' && req.method === 'GET') {
    const ch = db.channels[url.searchParams.get('channelId') || ''];
    if (!ch) return send(res, 404, { error: 'القناة غير موجودة' });
    if (ch.owner !== me.phone && isBlockedBy(ch.owner, me.phone))
      return send(res, 403, { error: 'القناة دي مش متاحة ليك' });
    const posts = db.channelPosts.filter(x => x.channelId === ch.id)
      .map(x => pubChannelPost(x, me.phone));
    return send(res, 200, { posts, channel: channelSummary(ch, me.phone) });
  }
  if (p === '/api/channels/react' && req.method === 'POST') {
    const __body15 = await readBody(req, res);
    if (__body15.__invalidBody) return;
    const { postId, emoji } = __body15;
    const post = db.channelPosts.find(x => x.id === postId);
    if (!post) return send(res, 404, { error: 'المنشور غير موجود' });
    post.reactions = post.reactions || {};
    if (emoji) post.reactions[me.phone] = String(emoji).slice(0, 8);
    else delete post.reactions[me.phone];
    save();
    return send(res, 200, { post: pubChannelPost(post, me.phone) });
  }
  if (p === '/api/channels/update' && req.method === 'POST') {
    const b = await readBody(req, res);
    if (b.__invalidBody) return;
    const ch = db.channels[b.channelId];
    if (!ch) return send(res, 404, { error: 'القناة غير موجودة' });
    if (ch.owner !== me.phone)
      return send(res, 403, { error: 'صاحب القناة بس يقدر يعدّلها' });
    if (b.name !== undefined && !String(b.name).trim())
      return send(res, 400, { error: 'اسم القناة ماينفعش يكون فاضي' });
    if (b.photo !== undefined && b.photo !== null
        && String(b.photo).length > 700000)
      return send(res, 413, { error: 'صورة القناة كبيرة أوي' });
    if (b.name !== undefined) ch.name = String(b.name).trim().slice(0, 80);
    if (b.description !== undefined)
      ch.description = String(b.description || '').slice(0, 500);
    if (b.photo !== undefined) ch.photo = b.photo ? String(b.photo) : '';
    save();
    return send(res, 200, { channel: channelSummary(ch, me.phone) });
  }
  if (p === '/api/channels/post/delete' && req.method === 'POST') {
    const b = await readBody(req, res);
    if (b.__invalidBody) return;
    const ch = db.channels[b.channelId];
    if (!ch) return send(res, 404, { error: 'القناة غير موجودة' });
    if (ch.owner !== me.phone)
      return send(res, 403, { error: 'صاحب القناة بس يقدر يحذف منشوراتها' });
    const idx = db.channelPosts.findIndex(x => x.id === b.postId
      && x.channelId === ch.id);
    if (idx < 0) return send(res, 404, { error: 'المنشور غير موجود' });
    db.channelPosts.splice(idx, 1);
    save();
    return send(res, 200, { ok: true });
  }
  if (p === '/api/channels/followers' && req.method === 'GET') {
    const ch = db.channels[url.searchParams.get('channelId') || ''];
    if (!ch) return send(res, 404, { error: 'القناة غير موجودة' });
    const mineCh = ch.owner === me.phone;
    const followingCh = (ch.followers || []).includes(me.phone);
    if (!mineCh && !followingCh)
      return send(res, 403, { error: 'تابع القناة الأول عشان تشوف متابعينها' });
    // المالك يشوف الأرقام، المتابِع يشوف الأسماء بس (خصوصية).
    const followers = (ch.followers || []).map(ph => {
      const u = db.users[ph];
      return mineCh
        ? { name: u ? u.name : ph, phone: ph }
        : { name: u ? u.name : 'مستخدم بلس شات' };
    });
    return send(res, 200, { followers,
      channel: channelSummary(ch, me.phone) });
  }
  if (p === '/api/channels/mute' && req.method === 'POST') {
    const b = await readBody(req, res);
    if (b.__invalidBody) return;
    const ch = db.channels[b.channelId];
    if (!ch) return send(res, 404, { error: 'القناة غير موجودة' });
    ch.mutedBy = ch.mutedBy || [];
    if (b.muted && !ch.mutedBy.includes(me.phone)) ch.mutedBy.push(me.phone);
    if (!b.muted) ch.mutedBy = ch.mutedBy.filter(x => x !== me.phone);
    save();
    return send(res, 200, { channel: channelSummary(ch, me.phone) });
  }
  if (p === '/api/channels/delete' && req.method === 'POST') {
    const __body16 = await readBody(req, res);
    if (__body16.__invalidBody) return;
    const { channelId } = __body16;
    const ch = db.channels[channelId];
    if (!ch) return send(res, 404, { error: 'القناة غير موجودة' });
    if (ch.owner !== me.phone) return send(res, 403, { error: 'صاحب القناة بس يقدر يحذفها' });
    delete db.channels[channelId];
    db.channelPosts = db.channelPosts.filter(x => x.channelId !== channelId);
    save();
    return send(res, 200, { ok: true });
  }

  // ---------- المجتمعات ----------
  if (p === '/api/communities' && req.method === 'POST') {
    const __body17 = await readBody(req, res);
    if (__body17.__invalidBody) return;
    const { name, description, photo, groupIds } = __body17;
    if (!name || !String(name).trim()) return send(res, 400, { error: 'اكتب اسم المجتمع' });
    const cm = { id: 'cm' + crypto.randomBytes(8).toString('hex'),
      name: String(name).slice(0, 80), description: String(description || '').slice(0, 500),
      photo: photo ? String(photo) : '', owner: me.phone, members: [me.phone],
      groupIds: [], createdAt: Date.now() };
    for (const gid of (Array.isArray(groupIds) ? groupIds : [])) {
      const g = db.groups[gid];
      if (g && isGroupAdmin(g, me.phone) && !cm.groupIds.includes(gid)) {
        cm.groupIds.push(gid);
        g.communityId = cm.id;
      }
    }
    db.communities[cm.id] = cm;
    save();
    return send(res, 200, { community: communitySummary(cm, me.phone) });
  }
  if (p === '/api/communities' && req.method === 'GET') {
    const list = Object.values(db.communities)
      .filter(cm => cm.owner === me.phone || (cm.members || []).includes(me.phone))
      .map(cm => communitySummary(cm, me.phone));
    return send(res, 200, { communities: list });
  }
  if (p === '/api/communities/all' && req.method === 'GET') {
    const list = Object.values(db.communities)
      .filter(cm => cm.owner === me.phone || !isBlockedBy(cm.owner, me.phone))
      .map(cm => communitySummary(cm, me.phone));
    return send(res, 200, { communities: list });
  }
  if (p === '/api/communities/add-group' && req.method === 'POST') {
    const __body18 = await readBody(req, res);
    if (__body18.__invalidBody) return;
    const { communityId, groupId } = __body18;
    const cm = db.communities[communityId];
    if (!cm) return send(res, 404, { error: 'المجتمع غير موجود' });
    if (cm.owner !== me.phone) return send(res, 403, { error: 'صاحب المجتمع بس يقدر يضيف مجموعات' });
    const g = db.groups[groupId];
    if (!g) return send(res, 404, { error: 'المجموعة غير موجودة' });
    if (!isGroupAdmin(g, me.phone))
      return send(res, 403, { error: 'لازم تكون مشرف في المجموعة عشان تربطها بمجتمع' });
    if (!cm.groupIds.includes(groupId)) cm.groupIds.push(groupId);
    g.communityId = cm.id;
    save();
    return send(res, 200, { community: communitySummary(cm, me.phone) });
  }
  if (p === '/api/communities/join' && req.method === 'POST') {
    const __body19 = await readBody(req, res);
    if (__body19.__invalidBody) return;
    const { communityId } = __body19;
    const cm = db.communities[communityId];
    if (!cm) return send(res, 404, { error: 'المجتمع غير موجود' });
    if (cm.owner !== me.phone && isBlockedBy(cm.owner, me.phone))
      return send(res, 403, { error: 'المجتمع ده مش متاح ليك' });
    cm.members = cm.members || [];
    if (!cm.members.includes(me.phone)) cm.members.push(me.phone);
    // الانضمام للمجتمع مش بيضيفك لمجموعاته ولا بيفتح تاريخ رسائلها؛
    // دخول أي مجموعة بيكون بعضوية صريحة فيها من مشرفيها.
    save();
    return send(res, 200, { community: communitySummary(cm, me.phone) });
  }

  // ---------- الحالات ----------
  // العقد: POST بيقبل mentions[] وrepostOf{phone,name} وaudio
  // (base64 صوت مرافق) وthumb؛ GET ?nomedia=1 من غير media/audio
  // لكن بالمصغرة والأحجام والتفاعلات والمنشن والريبوست، وviewers
  // بأوقاتها للمالك بس؛ الميديا الكاملة من /api/status/media.
  if (p === '/api/status' && req.method === 'POST') {
    const __body20 = await readBody(req, res);
    if (__body20.__invalidBody) return;
    const { kind, text, media, audio, thumb, mentions, repostOf,
      audience, exceptPhones, bg, font } = __body20;
    if (media && String(media).length > MAX_MEDIA) return send(res, 413, { error: 'الملف كبير أوي (الحد حوالي ٢MB)' });
    if (audio && String(audio).length > MAX_STATUS_AUDIO)
      return send(res, 413, { error: 'الصوت كبير أوي (الحد حوالي ١MB)' });
    if (!text && !media && !audio) return send(res, 400, { error: 'اكتب حالة أو اختار صورة' });
    // v0.9.3: أنواع الحالة نص/صورة/فيديو/صوتية + لون خلفية النص.
    // قبل كده النوع كان بيُفرض صورة/نص وبيتجاهل kind اللي جاي من التطبيق.
    const kinds = ['text', 'image', 'video', 'voice'];
    const k = kinds.includes(kind) ? kind
      : (media ? 'image' : (audio ? 'voice' : 'text'));
    // الصوتية ممكن تيجي في audio لوحده؛ الصورة/الفيديو محتاجين media
    if (k !== 'text' && !media && !(k === 'voice' && audio))
      return send(res, 400, { error: 'الحالة دي محتاجة ملف وسائط' });
    if (k === 'video') {
      const vc = statusVideoCheck(media);
      if (!vc.ok) return send(res, vc.code, { error: vc.error });
    }
    // منشن: مسجلين بس، من غيري ومن غير محظورين في أي اتجاه
    const mentionList = Array.isArray(mentions)
      ? [...new Set(mentions.map(normPhone))]
          .filter(ph => ph && ph !== me.phone && db.users[ph]
            && !db.users[ph].adminBlocked
            && !isBlockedBy(me.phone, ph) && !isBlockedBy(ph, me.phone))
          .slice(0, MAX_STATUS_MENTIONS)
      : [];
    // ريبوست: صاحب الحالة الأصلية؛ الاسم من السيرفر لو مسجل
    // عشان ما حدش ينسب حالة لغير صاحبها باسم مزيف
    let repost = null;
    if (repostOf && typeof repostOf === 'object') {
      const rp = normPhone(repostOf.phone);
      if (rp && rp.length >= 7) repost = { phone: rp,
        name: db.users[rp] ? db.users[rp].name
          : String(repostOf.name || rp).slice(0, 60) };
    }
    const s = { id: crypto.randomBytes(8).toString('hex'), phone: me.phone,
      kind: k, bg: /^#[0-9a-fA-F]{6}$/.test(String(bg || '')) ? String(bg) : '',
      font: ['sans', 'serif', 'mono', 'bold'].includes(font) ? font : 'sans',
      text: String(text || '').slice(0, 500),
      media: media ? String(media) : '',
      audio: audio ? String(audio) : '',
      // مصغرة أكبر من الحد بتتسقط بهدوء زي مصغرة الرسالة،
      // مش بتفشل نشر الحالة كلها
      thumb: (typeof thumb === 'string' && thumb.length <= MAX_STATUS_THUMB) ? thumb : '',
      mentions: mentionList, repostOf: repost, reactions: [],
      ts: Date.now(), viewers: [],
      audience: ['all', 'contacts', 'except', 'only', 'none'].includes(audience)
        ? audience : 'all',
      // الاستثناء الصريح بيتحفظ مهما كان الجمهور: مذكور ومستثنى
      // في نفس الوقت ما يشوفش الحالة
      exceptPhones: Array.isArray(exceptPhones)
        ? [...new Set(exceptPhones.map(normPhone).filter(Boolean))].slice(0, 500)
        : [] };
    db.statuses.push(s);
    pruneStatuses(); save();
    // إشعار منشن للي يقدر يشوف الحالة فعلًا بس (مش «لا أحد»
    // ولا مستثنى صراحة — دول المنشن ما بيفتحش لهم حاجة)
    for (const ph of mentionList) {
      if (!canSeeStatus(ph, s)) continue;
      try {
        notifyStatusEvent(ph, me.phone, { type: 'status-mention',
          statusId: s.id, from: me.phone, name: me.name,
          title: me.name, body: 'ذكرك في حالته 📣',
          ts: String(s.ts) }, { bypassDnd: true });
      } catch (e) { console.error('push notify error:', e && e.message); }
    }
    // إشعارات الحالات الجديدة: للي مفعّلها بس ويقدر يشوف الحالة
    // فعلًا (خصوصية/حظر/استثناء بيتحسموا في canSeeStatus)،
    // والمذكورين خدوا إشعار المنشن فما يتكررش.
    for (const ph of Object.keys(db.users)) {
      if (ph === me.phone || mentionList.includes(ph)) continue;
      const u2 = db.users[ph];
      const np2 = u2 && u2.notifPrefs;
      if (!u2 || !np2 || !(np2.statusNew
          || (Array.isArray(np2.statusContacts)
            && np2.statusContacts.includes(me.phone)))) continue;
      if (!canSeeStatus(ph, s)) continue;
      try {
        notifyStatusEvent(ph, me.phone, { type: 'status-new',
          statusId: s.id, from: me.phone, name: me.name,
          title: me.name, body: 'نشر حالة جديدة ✨',
          ts: String(s.ts) });
      } catch (e) { console.error('push notify error:', e && e.message); }
    }
    return send(res, 200, { status: pubStatus(s, me.phone, false) });
  }
  if (p === '/api/status' && req.method === 'GET') {
    pruneStatuses();
    const nomedia = url.searchParams.get('nomedia') === '1';
    const list = db.statuses.filter(s => canSeeStatus(me.phone, s))
      .map(s => pubStatus(s, me.phone, nomedia));
    return send(res, 200, { statuses: list });
  }
  // تحميل ميديا/صوت حالة واحدة عند الحاجة: اللي يقدر يشوف
  // الحالة بس (المالك/المذكور/الجمهور المسموح)، والحظر والخصوصية
  // بيتحسموا في canSeeStatus زي القائمة بالظبط.
  if (p === '/api/status/media' && req.method === 'GET') {
    pruneStatuses();
    const id = url.searchParams.get('id') || '';
    const part = url.searchParams.get('part') || 'media';
    if (part !== 'media' && part !== 'audio')
      return send(res, 400, { error: 'جزء غير معروف' });
    const s = db.statuses.find(x => x.id === id);
    if (!s) return send(res, 404, { error: 'الحالة غير موجودة' });
    if (!canSeeStatus(me.phone, s))
      return send(res, 403, { error: 'غير مسموح' });
    normalizeStatus(s);
    if (url.searchParams.get('raw') === '1') {
      // تشغيل من ملف: بايتات خام بثّية بدل JSON/base64 في الذاكرة.
      const rawMedia = part === 'audio' ? (s.audio || '') : (s.media || '');
      if (!rawMedia || rawMedia.length > MAX_MEDIA
          || rawMedia.length % 4 !== 0
          || !/^[A-Za-z0-9+/]+={0,2}$/.test(rawMedia))
        return send(res, 415, { error: 'ملف الحالة تالف' });
      const bytes = Buffer.from(rawMedia, 'base64');
      const cap = part === 'audio' ? 1050000 : MAX_STATUS_VIDEO_BYTES;
      if (!bytes.length || bytes.length > cap
          || bytes.toString('base64') !== rawMedia)
        return send(res, 415, { error: 'ملف الحالة تالف أو كبير' });
      if (part === 'media' && s.kind === 'video'
          && !statusVideoCheck(rawMedia).ok)
        return send(res, 415,
          { error: 'فيديو الحالة تالف أو صيغته مش مدعومة' });
      if (res.headersSent || res.writableEnded) return;
      res.writeHead(200, {
        'Content-Type': part === 'audio' || s.kind === 'voice'
          ? 'audio/mp4' : s.kind === 'video' ? 'video/mp4'
          : 'application/octet-stream',
        'Content-Length': bytes.length,
        'Cache-Control': 'private, max-age=3600',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers':
          'Content-Type, Authorization, X-Admin-Key, If-None-Match',
        'Access-Control-Allow-Methods':
          'GET, POST, PUT, DELETE, OPTIONS' });
      return res.end(bytes);
    }
    return send(res, 200, part === 'audio'
      ? { id: s.id, part, kind: s.kind, audio: s.audio || '' }
      : { id: s.id, part, kind: s.kind, media: s.media || '' });
  }
  // تفاعل مع حالة: إيموجي جديد بيبدل القديم، ونفس الإيموجي أو
  // الفارغ بيشيل التفاعل. صاحب الحالة ما بيتفاعلش مع حالته.
  if (p === '/api/status/react' && req.method === 'POST') {
    const b = await readBody(req, res);
    if (b.__invalidBody) return;
    pruneStatuses();
    const s = db.statuses.find(x => x.id === b.id);
    if (!s) return send(res, 404, { error: 'الحالة غير موجودة' });
    if (s.phone === me.phone)
      return send(res, 403, { error: 'ما تقدرش تتفاعل مع حالتك' });
    if (!canSeeStatus(me.phone, s))
      return send(res, 403, { error: 'غير مسموح' });
    normalizeStatus(s);
    const emoji = Array.from(String(b.emoji || '').trim()).slice(0, 8).join('');
    const idx = s.reactions.findIndex(r => r.phone === me.phone);
    const prev = idx >= 0 ? s.reactions[idx].emoji : '';
    let mine = '';
    if (!emoji || emoji === prev) {
      if (idx >= 0) s.reactions.splice(idx, 1);
    } else if (idx >= 0) { s.reactions[idx].emoji = emoji; mine = emoji; }
    else { s.reactions.push({ phone: me.phone, emoji }); mine = emoji; }
    save();
    // إشعار المالك عند إضافة/تبديل بس، مش عند الإزالة
    if (mine && mine !== prev) {
      try {
        notifyStatusEvent(s.phone, me.phone, { type: 'status-reaction',
          statusId: s.id, from: me.phone, name: me.name, emoji: mine,
          title: me.name, body: 'تفاعل مع حالتك ' + mine,
          ts: String(Date.now()) });
      } catch (e) { console.error('push notify error:', e && e.message); }
    }
    return send(res, 200, { ok: true, id: s.id,
      reactions: s.reactions, myReaction: mine });
  }
  if (p === '/api/status/delete' && req.method === 'POST') {
    const b = await readBody(req, res);
    if (b.__invalidBody) return;
    const s = db.statuses.find(x => x.id === b.id);
    if (!s || s.phone !== me.phone)
      return send(res, 403, { error: 'دي مش حالتك أو اتحذفت خلاص' });
    db.statuses = db.statuses.filter(x => x.id !== b.id);
    save();
    return send(res, 200, { ok: true });
  }
  if (p === '/api/status/view' && req.method === 'POST') {
    const __body21 = await readBody(req, res);
    if (__body21.__invalidBody) return;
    const { id } = __body21;
    const s = db.statuses.find(x => x.id === id);
    if (s && s.phone !== me.phone && canSeeStatus(me.phone, s)
        && !(me.privacy && me.privacy.hideStatusViews)) {
      normalizeStatus(s);
      const ex = s.viewers.find(v => v.phone === me.phone);
      // وقت أول مشاهدة هو اللي بيتحفظ؛ مشاهدة قديمة من غير وقت
      // (ts=0) بتاخد وقتها دلوقتي
      if (!ex) { s.viewers.push({ phone: me.phone, ts: Date.now() }); save(); }
      else if (!ex.ts) { ex.ts = Date.now(); save(); }
    }
    return send(res, 200, { ok: true });
  }



// إشعار دعوة مكالمة جماعية: WS فوري + FCM عالي الأولوية للمدعوين بس.
// الصلاحيات والحظر اتفحصوا في group-call-service قبل الدعوة.
function notifyGroupCallInvite(phones, creator, room) {
  wsNotify(phones, 'group-call');
  if (!fcm.enabled) return;
  const group = db.groups[room.groupId];
  for (const ph of phones) {
    const u = db.users[ph];
    if (!u || u.adminBlocked || isBlockedBy(ph, creator.phone)) continue;
    const data = { type: 'group-call-invite', roomId: room.roomId, to: ph,
      groupId: room.groupId, from: creator.phone, name: creator.name,
      groupName: group ? group.name : '', video: room.kind === 'video' ? '1' : '0',
      ts: String(room.createdAt), title: group ? group.name : creator.name,
      body: room.kind === 'video' ? 'مكالمة فيديو جماعية واردة 📹'
        : 'مكالمة صوتية جماعية واردة 📞' };
    const seen = new Set();
    for (const tok of Object.keys(db.tokens)) {
      const e = db.tokens[tok];
      if (!e || typeof e !== 'object' || e.phone !== ph || !e.fcmToken) continue;
      if (e.expiresAt && e.expiresAt < Date.now() || seen.has(e.fcmToken)) continue;
      seen.add(e.fcmToken);
      const fcmToken = e.fcmToken;
      fcm.send(fcmToken, data, { ttlSec: 60 }).then(r => {
        if (r && r.dead) {
          let changed = false;
          for (const t2 of Object.keys(db.tokens)) {
            const e2 = db.tokens[t2];
            if (e2 && typeof e2 === 'object' && e2.fcmToken === fcmToken) {
              delete e2.fcmToken; changed = true;
            }
          }
          if (changed) save();
        }
      }).catch(() => {});
    }
  }
}


  // ---------- دليل مفاتيح E2EE (مقفول افتراضيًا) ----------
  // دي حزم مفاتيح عامة بس، مش تشفير رسائل شغال. التفعيل بعلم بيئة
  // صريح لحد ما عميل الأندرويد وبروتوكول الرسائل يجهزوا ويتجربوا.
  if (p.startsWith('/api/e2ee/')) {
    if (!E2EE_DIRECTORY_ENABLED || e2eeDirectoryBroken)
      return send(res, 503, { error: 'التشفير الطرفي لسه مش مفعّل', e2eeDirectory: false });
    if (me.phone === 'pluschat')
      return send(res, 403, { error: 'الحساب الرسمي بره التشفير الطرفي' });
    const e2eeError = (result) => {
      const code = result.error === 'forbidden' || result.error === 'device_not_found'
        || result.error === 'bundle_not_found' ? 404
        : result.error === 'device_limit' || result.error === 'one_time_prekey_limit'
          || result.error === 'duplicate_public_key' || result.error === 'duplicate_key_id'
          || result.error === 'bundle_exists' || result.error === 'signed_prekey_reused' ? 409 : 400;
      return send(res, code, { error: 'بيانات مفاتيح التشفير غير صحيحة', code: result.error });
    };
    if (p === '/api/e2ee/devices/bundle' && req.method === 'POST') {
      if (budgetExceeded('e2ee-bundle|' + me.phone, 1, 60))
        return send(res, 429, { error: 'طلبات مفاتيح كتير. استنى شوية.' });
      const b = await readBody(req, res);
      if (b.__invalidBody) return;
      const result = e2eeDirectory.registerDeviceBundle(me.phone, b);
      if (!result.ok) return e2eeError(result);
      // اربط الحزمة بجلسة الجهاز الحالي: فصل الجلسة يحذف حزمتها.
      const cur = bearerToken(req);
      let entry = db.tokens[tokenKey(cur)];
      if (typeof entry === 'string') {
        entry = { phone: entry, device: '', createdAt: Date.now(),
          lastSeenAt: Date.now(), expiresAt: Date.now() + TOKEN_TTL };
        db.tokens[tokenKey(cur)] = entry;
      }
      if (entry && typeof entry === 'object') entry.e2eeDeviceId = b.deviceId;
      persistE2eeDirectory();
      save();
      return send(res, 200, result);
    }
    if (p === '/api/e2ee/devices/signed-prekey' && req.method === 'POST') {
      if (budgetExceeded('e2ee-signed|' + me.phone, 1, 60))
        return send(res, 429, { error: 'طلبات مفاتيح كتير. استنى شوية.' });
      const b = await readBody(req, res);
      if (b.__invalidBody) return;
      const result = e2eeDirectory.replaceSignedPreKey(me.phone, b.deviceId, b.signedPreKey);
      if (!result.ok) return e2eeError(result);
      persistE2eeDirectory();
      return send(res, 200, result);
    }
    if (p === '/api/e2ee/devices/one-time-prekeys' && req.method === 'POST') {
      if (budgetExceeded('e2ee-otp|' + me.phone, 1, 120))
        return send(res, 429, { error: 'طلبات مفاتيح كتير. استنى شوية.' });
      const b = await readBody(req, res);
      if (b.__invalidBody) return;
      const result = e2eeDirectory.addOneTimePreKeys(me.phone, b.deviceId, b.oneTimePreKeys);
      if (!result.ok) return e2eeError(result);
      persistE2eeDirectory();
      return send(res, 200, result);
    }
    if (p === '/api/e2ee/devices/status' && req.method === 'GET') {
      const result = e2eeDirectory.preKeyStatus(me.phone, url.searchParams.get('deviceId') || '');
      if (!result.ok) return e2eeError(result);
      return send(res, 200, result);
    }
    if (p === '/api/e2ee/devices/remove' && req.method === 'POST') {
      const b = await readBody(req, res);
      if (b.__invalidBody) return;
      const result = e2eeDirectory.removeDevice(me.phone, b.deviceId);
      if (!result.ok) return e2eeError(result);
      persistE2eeDirectory();
      return send(res, 200, result);
    }
    const userMatch = p.match(/^\/api\/e2ee\/users\/([^/]+)\/(devices|claim)$/);
    if (userMatch) {
      const target = normPhone(decodeURIComponent(userMatch[1]));
      const targetUser = target && db.users[target];
      const canAccess = () => !!targetUser && !targetUser.adminBlocked
        && target !== 'pluschat' && !blockedEither(me.phone, target);
      if (userMatch[2] === 'devices' && req.method === 'GET') {
        if (budgetExceeded('e2ee-devices|' + me.phone, 1, 300))
          return send(res, 429, { error: 'طلبات مفاتيح كتير. استنى شوية.' });
        const result = e2eeDirectory.getDevices({
          requesterId: me.phone, userId: target || '', canAccess });
        if (!result.ok) return e2eeError(result);
        return send(res, 200, result);
      }
      if (userMatch[2] === 'claim' && req.method === 'POST') {
        if (budgetExceeded('e2ee-claim|' + me.phone, 1, 120))
          return send(res, 429, { error: 'طلبات مفاتيح كتير. استنى شوية.' });
        const b = await readBody(req, res);
        if (b.__invalidBody) return;
        const result = b.deviceId
          ? e2eeDirectory.claimPreKeyBundle({
              requesterId: me.phone, userId: target || '', deviceId: b.deviceId, canAccess })
          : e2eeDirectory.claimPreKeyBundles({
              requesterId: me.phone, userId: target || '', canAccess });
        if (!result.ok) return e2eeError(result);
        // حذف one-time prekey لازم يتحفظ قبل تسليم الحزمة، وإلا إعادة
        // تشغيل من حالة قديمة ممكن تسلّم نفس المفتاح مرتين.
        if (!await persistE2eeDirectoryDurable())
          return send(res, 503, { error: 'مش قادرين نحفظ حالة المفاتيح دلوقتي. حاول تاني.' });
        return send(res, 200, result);
      }
    }
    return send(res, 404, { error: 'غير موجود' });
  }

  // ---------- تخزين وسائط سحابي (S3/B2، روابط موقعة قصيرة) ----------
  // ترحيل تدريجي آمن: الوسائط الحالية base64 زي ما هي، والنهايات دي
  // للرفع/التنزيل/الحذف المباشر من التخزين لما العميل يتبناها.
  // الصلاحيات: المالك بس يرفع ويشارك ويحذف؛ التنزيل للمالك أو لمن
  // شاركهم المالك صراحة، مع احترام الحظر. من غير مفاتيح B2 في
  // البيئة: 503 صريحة وhealth mediaStorage:false.
  if (p.startsWith('/api/media/')) {
    if (!mediaStorage.configured)
      return send(res, 503, { error: 'التخزين السحابي لسه مش مفعّل',
        mediaStorage: false });
    if (!db.mediaObjects || typeof db.mediaObjects !== 'object')
      db.mediaObjects = {};
    const mediaError = (e) => send(res,
      e && e.code === 'MEDIA_STORAGE_NOT_CONFIGURED' ? 503 : 400,
      { error: 'طلب وسائط غير صحيح', code: e && e.code });
    if (p === '/api/media/upload-url' && req.method === 'POST') {
      if (budgetExceeded('media-up|' + me.phone, 1, 300))
        return send(res, 429, { error: 'طلبات رفع كتير. استنى شوية.' });
      const b = await readBody(req, res);
      if (b.__invalidBody) return;
      try {
        const kind = ['media', 'avatar', 'status'].includes(b.kind)
          ? b.kind : 'media';
        const key = mediaStorage.buildObjectKey({ kind,
          ownerId: me.phone, contentType: b.contentType });
        const r = mediaStorage.presignPut({ key,
          contentType: b.contentType, contentLength: b.contentLength,
          expiresSeconds: 300 });
        db.mediaObjects[key] = { owner: me.phone, kind,
          contentType: r.contentType, size: r.contentLength,
          sharedWith: [], createdAt: Date.now() };
        save();
        return send(res, 200, { ok: true, key, uploadUrl: r.url,
          requiredHeaders: r.requiredHeaders, expiresAt: r.expiresAt });
      } catch (e) { return mediaError(e); }
    }
    if (p === '/api/media/share' && req.method === 'POST') {
      const b = await readBody(req, res);
      if (b.__invalidBody) return;
      const rec = db.mediaObjects[b.key];
      if (!rec || rec.owner !== me.phone)
        return send(res, 404, { error: 'الملف غير موجود' });
      const targets = (Array.isArray(b.toPhones) ? b.toPhones : [])
        .map(x => normPhone(x)).filter(ph => ph && ph !== me.phone
          && db.users[ph] && !db.users[ph].adminBlocked
          && !blockedEither(me.phone, ph));
      rec.sharedWith = [...new Set([...(rec.sharedWith || []),
        ...targets])].slice(0, 512);
      save();
      return send(res, 200, { ok: true, sharedWith: rec.sharedWith.length });
    }
    if (p === '/api/media/download-url' && req.method === 'POST') {
      if (budgetExceeded('media-down|' + me.phone, 1, 600))
        return send(res, 429, { error: 'طلبات تنزيل كتير. استنى شوية.' });
      const b = await readBody(req, res);
      if (b.__invalidBody) return;
      const rec = db.mediaObjects[b.key];
      const allowed = rec && (rec.owner === me.phone
        || ((rec.sharedWith || []).includes(me.phone)
          && !blockedEither(rec.owner, me.phone)));
      if (!allowed) return send(res, 404, { error: 'الملف غير موجود' });
      try {
        const r = mediaStorage.presignGet({ key: b.key,
          expiresSeconds: 300 });
        return send(res, 200, { ok: true, key: b.key,
          downloadUrl: r.url, expiresAt: r.expiresAt,
          contentType: rec.contentType, size: rec.size });
      } catch (e) { return mediaError(e); }
    }
    if (p === '/api/media/object' && req.method === 'DELETE') {
      const b = await readBody(req, res);
      if (b.__invalidBody) return;
      const rec = db.mediaObjects[b.key];
      if (!rec || rec.owner !== me.phone)
        return send(res, 404, { error: 'الملف غير موجود' });
      try {
        await mediaStorage.deleteObject(b.key);
        delete db.mediaObjects[b.key];
        save();
        return send(res, 200, { ok: true, deleted: true });
      } catch (e) {
        return send(res, 502, { error: 'حذف الملف من التخزين فشل، حاول تاني' });
      }
    }
    return send(res, 404, { error: 'غير موجود' });
  }

  // ---------- مكالمات جماعية mesh ----------
  // إشارة سيرفر + واجهة أندرويد بعدة PeerConnections (v1.5.9).
  // مفعّلة افتراضيًا، وPLUSCHAT_GROUP_CALLS=0 يقفلها.
  if (p.startsWith('/api/group-calls')) {
    if (!GROUP_CALLS_ENABLED)
      return send(res, 503, { error: 'المكالمات الجماعية لسه مش مفعّلة', groupCalls: false });
    if (me.phone === 'pluschat')
      return send(res, 403, { error: 'الحساب الرسمي مش بيعمل مكالمات' });
    const groupCallError = (result) => {
      const code = result.error === 'rate-limit' || result.error === 'signal-rate-limit' ? 429
        : result.error === 'room-not-found' || result.error === 'not-invited' ? 404
        : result.error === 'not-group-member' || result.error === 'unavailable'
          || result.error === 'peer-unavailable' || result.error === 'user-unavailable' ? 403
        : result.error && result.error.startsWith('invalid') ? 400 : 409;
      return send(res, code, { error: 'طلب المكالمة الجماعية اترفض', code: result.error,
        retryAfterMs: result.retryAfterMs || 0, room: result.room || null });
    };
    const inviteeIds = (list) => (Array.isArray(list) ? list : [])
      .map(x => normPhone(x)).filter(Boolean);
    if (p === '/api/group-calls' && req.method === 'POST') {
      const b = await readBody(req, res);
      if (b.__invalidBody) return;
      const result = await groupCallService.createCall({
        groupId: b.groupId, creatorId: me.phone,
        kind: b.video === true ? 'video' : (b.kind || 'audio'),
        inviteeIds: inviteeIds(b.inviteePhones) });
      if (!result.ok) return groupCallError(result);
      notifyGroupCallInvite(result.invites, me, result.room);
      return send(res, 200, result);
    }
    if (p === '/api/group-calls/invite' && req.method === 'POST') {
      const b = await readBody(req, res);
      if (b.__invalidBody) return;
      const result = await groupCallService.invite(b.roomId, me.phone, inviteeIds(b.inviteePhones));
      if (!result.ok) return groupCallError(result);
      notifyGroupCallInvite(result.invited, me, result.room);
      return send(res, 200, result);
    }
    if (p === '/api/group-calls/accept' && req.method === 'POST') {
      const b = await readBody(req, res);
      if (b.__invalidBody) return;
      const result = await groupCallService.accept(b.roomId, me.phone);
      if (!result.ok) return groupCallError(result);
      wsNotify(result.peers, 'group-call');
      return send(res, 200, result);
    }
    if (p === '/api/group-calls/reject' && req.method === 'POST') {
      const b = await readBody(req, res);
      if (b.__invalidBody) return;
      const result = await groupCallService.reject(b.roomId, me.phone);
      if (!result.ok) return groupCallError(result);
      const participants = (result.room.participants || []).map(x => x.userId);
      wsNotify(participants, 'group-call');
      return send(res, 200, result);
    }
    if (p === '/api/group-calls/leave' && req.method === 'POST') {
      const b = await readBody(req, res);
      if (b.__invalidBody) return;
      const result = await groupCallService.leave(b.roomId, me.phone);
      if (!result.ok) return groupCallError(result);
      wsNotify(result.remainingJoined || [], 'group-call');
      return send(res, 200, result);
    }
    if (p === '/api/group-calls/signal' && req.method === 'POST') {
      const b = await readBody(req, res);
      if (b.__invalidBody) return;
      const to = normPhone(b.toPhone);
      const result = await groupCallService.signal(
        b.roomId, me.phone, to || '', b.type, b.payload);
      if (!result.ok) return groupCallError(result);
      wsNotify([result.deliverTo], 'group-call');
      return send(res, 200, result);
    }
    if (p === '/api/group-calls/state' && req.method === 'GET') {
      const result = await groupCallService.getState(
        url.searchParams.get('roomId') || '', me.phone);
      if (!result.ok) return groupCallError(result);
      return send(res, 200, result);
    }
    if (p === '/api/group-calls/poll' && req.method === 'GET') {
      const result = await groupCallService.poll(me.phone, {
        afterCursor: Number(url.searchParams.get('cursor') || 0),
        limit: Number(url.searchParams.get('limit') || 50) });
      if (!result.ok) return groupCallError(result);
      return send(res, 200, result);
    }
    return send(res, 404, { error: 'غير موجود' });
  }

  // ---------- المكالمات ----------
  if (p === '/api/calls/ice-servers' && req.method === 'GET') {
    if (budgetExceeded('ice|' + me.phone, 1, ICE_RATE_LIMIT_PER_HOUR))
      return send(res, 429, { error: 'طلبات مكالمات كتير في وقت قصير. استنى شوية وحاول تاني.' });
    const ice = await turn.iceServers();
    return send(res, 200, ice);
  }
  if (p === '/api/calls/start' && req.method === 'POST') {
    const b = await readBody(req, res);
    if (b.__invalidBody) return;
    sweepCalls();
    if (String(b.toPhone || '').trim().toLowerCase() === 'pluschat' || me.phone === 'pluschat')
      return send(res, 403, { error: 'الحساب الرسمي مش بيستقبل ولا بيعمل مكالمات' });
    const to = normPhone(b.toPhone);
    if (!to || to === me.phone)
      return send(res, 400, { error: 'رقم غير صحيح' });
    if (!b.sdp || String(b.sdp).length > 30000)
      return send(res, 400, { error: 'بيانات المكالمة ناقصة' });
    const callee = db.users[to];
    if (!callee || callee.adminBlocked)
      return send(res, 404, { error: 'المستخدم غير موجود على بلس شات بعد' });
    if (isBlockedBy(to, me.phone))
      return send(res, 403, { error: 'مش قادر تتصل بالمستخدم ده' });
    if (isBlockedBy(me.phone, to))
      return send(res, 403, { error: 'انت حاظر المستخدم ده، فك الحظر الأول' });
    if (!canSee(me, callee, 'calls'))
      return send(res, 403, { error: 'المستخدم قافل المكالمات من الخصوصية' });
    if (callBusy(me.phone) || (GROUP_CALLS_ENABLED && groupCallService.isJoined(me.phone)))
      return send(res, 409, { error: 'انت في مكالمة أصلاً', busy: true });
    if (GROUP_CALLS_ENABLED && groupCallService.isJoined(to))
      return send(res, 409, { error: 'المستخدم مشغول في مكالمة تانية', busy: true });
    if (callBusy(to))
      return send(res, 409, { error: 'المستخدم مشغول في مكالمة تانية', busy: true });
    const c = { id: 'call' + crypto.randomBytes(10).toString('hex'),
      from: me.phone, to, video: b.video === true, state: 'ringing',
      offer: String(b.sdp), answer: '', ringingAck: false,
      createdAt: Date.now(), answeredAt: 0, endStatus: '',
      signals: [], signalSeq: 0, timer: null };
    c.timer = setTimeout(() => expireRinging(c), CALL_RING_TIMEOUT_MS);
    if (c.timer.unref) c.timer.unref();
    activeCalls.set(c.id, c);
    try {
      notifyCallEvent(c, 'incoming-call');
      scheduleCallPushRetries(c);
    } catch (e) {
      console.error('call push error:', e && e.message);
    }
    return send(res, 200, { call: pubCall(c, me.phone) });
  }
  if (p === '/api/calls/pending' && req.method === 'GET') {
    sweepCalls();
    const list = [];
    for (const c of activeCalls.values())
      if (c.state === 'ringing' && c.to === me.phone)
        list.push(Object.assign(pubCall(c, me.phone), { offer: c.offer }));
    return send(res, 200, { calls: list });
  }
  if (p === '/api/calls/state' && req.method === 'GET') {
    sweepCalls();
    const c = activeCalls.get(url.searchParams.get('callId') || '');
    if (!c || (c.from !== me.phone && c.to !== me.phone))
      return send(res, 404, { error: 'المكالمة غير موجودة' });
    const since = parseInt(url.searchParams.get('since') || '0', 10) || 0;
    const signals = c.signals.filter(sg => sg.seq > since && sg.to === me.phone)
      .map(sg => ({ seq: sg.seq, kind: sg.kind, candidate: sg.candidate,
        sdp: sg.sdp || '' }));
    return send(res, 200, { call: pubCall(c, me.phone),
      answer: c.from === me.phone ? c.answer : '',
      offer: c.to === me.phone ? c.offer : '',
      signals, signalCursor: c.signalSeq });
  }
  if (p === '/api/calls/signal' && req.method === 'POST') {
    const b = await readBody(req, res);
    if (b.__invalidBody) return;
    sweepCalls();
    const c = activeCalls.get(b.callId || '');
    if (!c || (c.from !== me.phone && c.to !== me.phone))
      return send(res, 404, { error: 'المكالمة غير موجودة' });
    const kind = b.kind;
    // امتلاء الإشارات خطأ واضح مش 200 صامت: العميل لازم يعرف إن
    // إشارته ما وصلتش بدل ما يستنى مكالمة مش هتكمل.
    const signalsFull = () => send(res, 429,
      { error: 'إشارات المكالمة مليانة. اقفل المكالمة وحاول تاني.',
        signalsFull: true });
    if (kind === 'ice') {
      if (c.state === 'ended') return send(res, 409, { error: 'المكالمة خلصت' });
      if (!b.candidate || String(b.candidate).length > 4000)
        return send(res, 400, { error: 'بيانات اتصال غير صحيحة' });
      if (c.signals.length >= 500) return signalsFull();
      c.signals.push({ seq: ++c.signalSeq, to: c.from === me.phone ? c.to : c.from,
        kind: 'ice', candidate: String(b.candidate) });
      return send(res, 200, { ok: true });
    }
    if (kind === 'ringing') {
      if (c.to !== me.phone || c.state !== 'ringing')
        return send(res, 409, { error: 'المكالمة مش بترن' });
      c.ringingAck = true;
      return send(res, 200, { ok: true, call: pubCall(c, me.phone) });
    }
    if (kind === 'answer') {
      if (c.to !== me.phone)
        return send(res, 403, { error: 'المستلم بس يقدر يرد' });
      if (c.state !== 'ringing')
        return send(res, 409, { error: 'المكالمة مش بترن' });
      if (!b.sdp || String(b.sdp).length > 30000)
        return send(res, 400, { error: 'بيانات المكالمة ناقصة' });
      c.answer = String(b.sdp);
      c.state = 'active'; c.answeredAt = Date.now();
      if (c.timer) { clearTimeout(c.timer); c.timer = null; }
      if (c.pushTimers) { for (const t of c.pushTimers) clearTimeout(t); c.pushTimers = []; }
      return send(res, 200, { ok: true, call: pubCall(c, me.phone) });
    }
    // إعادة تفاوض ICE أثناء مكالمة نشطة (v1.1.2): الشبكة اتغيرت
    // أو الاتصال قطع، فالمتصل يبعت عرض جديد والمستلم يرد، بدل ما
    // المكالمة تخرج نهائيًا عند أول FAILED.
    if (kind === 'reoffer') {
      if (c.from !== me.phone || c.state !== 'active')
        return send(res, 409, { error: 'إعادة التفاوض للمتصل في مكالمة نشطة بس' });
      if (!b.sdp || String(b.sdp).length > 30000)
        return send(res, 400, { error: 'بيانات المكالمة ناقصة' });
      if (c.signals.length >= 500) return signalsFull();
      c.offer = String(b.sdp);
      c.signals.push({ seq: ++c.signalSeq, to: c.to, kind: 'reoffer',
        candidate: '', sdp: String(b.sdp) });
      return send(res, 200, { ok: true });
    }
    if (kind === 'reanswer') {
      if (c.to !== me.phone || c.state !== 'active')
        return send(res, 409, { error: 'إعادة التفاوض للمستلم في مكالمة نشطة بس' });
      if (!b.sdp || String(b.sdp).length > 30000)
        return send(res, 400, { error: 'بيانات المكالمة ناقصة' });
      if (c.signals.length >= 500) return signalsFull();
      c.answer = String(b.sdp);
      c.signals.push({ seq: ++c.signalSeq, to: c.from, kind: 'reanswer',
        candidate: '', sdp: String(b.sdp) });
      return send(res, 200, { ok: true });
    }
    if (kind === 'restart-request') {
      if (c.state !== 'active')
        return send(res, 409, { error: 'المكالمة مش نشطة' });
      if (c.signals.length >= 500) return signalsFull();
      c.signals.push({ seq: ++c.signalSeq,
        to: c.from === me.phone ? c.to : c.from,
        kind: 'restart-request', candidate: '', sdp: '' });
      return send(res, 200, { ok: true });
    }
    if (kind === 'reject') {
      if (c.to !== me.phone)
        return send(res, 403, { error: 'المستلم بس يقدر يرفض' });
      if (c.state !== 'ringing')
        return send(res, 409, { error: 'المكالمة مش بترن' });
      finishCall(c, 'rejected');
      return send(res, 200, { ok: true, call: pubCall(c, me.phone) });
    }
    if (kind === 'end') {
      if (c.state === 'ended')
        return send(res, 200, { ok: true, call: pubCall(c, me.phone) });
      const status = c.state === 'active' ? 'completed'
        : (c.from === me.phone ? 'cancelled' : 'rejected');
      finishCall(c, status);
      return send(res, 200, { ok: true, call: pubCall(c, me.phone) });
    }
    return send(res, 400, { error: 'إشارة مكالمة غير معروفة' });
  }
  if (p === '/api/calls/history' && req.method === 'GET') {
    sweepCalls();
    const list = db.calls.filter(c => c.from === me.phone || c.to === me.phone)
      .slice(-100).reverse().map(c => {
        const peerPhone = c.from === me.phone ? c.to : c.from;
        const peer = db.users[peerPhone];
        return { id: c.id, peer: peerPhone,
          peerName: peer ? peer.name : peerPhone,
          peerPhoto: peer && canSee(me, peer, 'photo') ? (peer.photo || '') : '',
          direction: c.from === me.phone ? 'outgoing' : 'incoming',
          video: !!c.video, status: c.status, ts: c.ts,
          durationSec: c.durationSec || 0 };
      });
    return send(res, 200, { calls: list });
  }

  // ---------- الرسائل ----------
  if (p === '/api/messages' && req.method === 'POST') {
    const b = await readBody(req, res);
    if (b.__invalidBody) return;
    const { clientId, body, kind, media, thumb, replyTo, forwarded, groupId,
      extra, viewOnce, disappearSec } = b;
    const to = b.toPhone === 'pluschat' ? 'pluschat' : normPhone(b.toPhone);
    const k = ['text', 'image', 'voice', 'video', 'document', 'location',
      'contact', 'poll', 'sticker'].includes(kind) ? kind : 'text';
    if (!clientId || (!to && !groupId)) return send(res, 400, { error: 'بيانات ناقصة' });
    // بادئات محجوزة لرسائل السيرفر نفسه (مكالمة/إعلان/دعم)
    if (/^(call-|ann-|adm-)/.test(String(clientId)))
      return send(res, 400, { error: 'معرّف رسالة غير صالح' });
    if (k === 'text' && !body) return send(res, 400, { error: 'بيانات ناقصة' });
    if (k === 'sticker' && !media
        && (!String(body || '').trim() || String(body).length > 32))
      return send(res, 400, { error: 'الملصق ده تالف' });
    if (media && String(media).length > MAX_MEDIA) return send(res, 413, { error: 'الملف كبير أوي (الحد حوالي ٢MB)' });
    let group = null;
    if (groupId) {
      group = db.groups[groupId];
      if (!group || !group.members.includes(me.phone)) return send(res, 404, { error: 'المجموعة غير موجودة' });
      if (group.adminsOnly && !isGroupAdmin(group, me.phone))
        return send(res, 403, { error: 'المشرفين بس يقدروا يبعتوا في المجموعة دي' });
    } else {
      if (to === 'pluschat') ensureOfficial();
      if (!db.users[to]) return send(res, 404, { error: 'المستلم غير مسجل على بلس شات بعد' });
      if (isBlockedBy(to, me.phone)) return send(res, 403, { error: 'مش قادر تبعت للمستخدم ده' });
      if (isBlockedBy(me.phone, to)) return send(res, 403, { error: 'انت حاظر المستخدم ده، فك الحظر الأول' });
      let isBroadcast = b.broadcast === true;
      if (!isBroadcast && typeof extra === 'string') {
        try { isBroadcast = JSON.parse(extra).broadcast === true; }
        catch (e) { }
      }
      if (isBroadcast && to !== 'pluschat'
          && !canSee(me, db.users[to], 'broadcast'))
        return send(res, 403, { error: 'المستخدم قافل الرسائل الجماعية من الخصوصية' });
    }
    let msg = db.messages.find(m => m.from === me.phone && m.clientId === clientId);
    if (!msg) {
      const ts = Date.now();
      const dSec = Math.min(7776000, Math.max(0, parseInt(disappearSec, 10) || 0));
      msg = { id: crypto.randomBytes(8).toString('hex'), seq: ++db.seq, clientId,
        from: me.phone, to: group ? '' : to, groupId: group ? group.id : '',
        kind: k, body: String(body || '').slice(0, 4000),
        media: media ? String(media) : '',
        // viewOnce من غير مصغرة خالص على السيرفر، حتى لو عميل
        // قديم بعتها: المصغرة بتكشف الصورة قبل ما تتفتح.
        thumb: (!viewOnce && typeof thumb === 'string'
          && thumb.length <= 70000) ? thumb : '',
        replyTo: replyTo && replyTo.body ? { body: String(replyTo.body).slice(0, 300),
          from: String(replyTo.from || ''),
          clientId: String(replyTo.clientId || '').slice(0, 128) } : null,
        forwarded: !!forwarded, reactions: {}, editedAt: null, deletedForAll: false,
        ts, deliveredAt: (!group && to === me.phone) ? ts : null,
        readAt: (!group && to === me.phone) ? ts : null,
        deliveredBy: (!group && to === me.phone) ? [me.phone] : [],
        readBy: (!group && to === me.phone) ? [me.phone] : [],
        extra: (typeof extra === 'string' ? extra
          : (extra === undefined || extra === null ? '' : JSON.stringify(extra))).slice(0, 4000),
        viewOnce: !!viewOnce, viewedOnce: false, viewedOnceBy: [],
        disappearSec: dSec > 0 ? dSec : 0,
        expiresAt: dSec > 0 ? ts + dSec * 1000 : null, pollVotes: {},
        mentions: group && Array.isArray(b.mentions)
          ? [...new Set(b.mentions.map(normPhone))]
              .filter(ph => ph !== me.phone && group.members.includes(ph))
              .slice(0, 20)
          : [] };
      db.messages.push(msg);
      indexMessage(msg);
      save();
      let push = 'skip';
      try { push = notifyNewMessage(msg, group) || 'skip'; } catch (e) {
        push = 'fail';
        console.error('push notify error:', e && e.message);
      }
      logEvent('message_sent', { kind: k,
        scope: group ? 'group' : 'direct', push });
    } else if (msg.viewOnce && msg.thumb) {
      msg.thumb = ''; save();
    }
    return send(res, 200, { message: pubMessage(msg, me.phone) });
  }

  if (p === '/api/messages/action' && req.method === 'POST') {
    const __body22 = await readBody(req, res);
    if (__body22.__invalidBody) return;
    const { id, clientId, action, emoji, body, optionIndex } = __body22;
    // clientId مش فريد عالميًا: طابق رسالة أنا طرف فيها بس، عشان
    // تصادم/تخمين clientId ما يوصّلش لرسالة ناس تانية
    const msg = (id && db.messages.find(m => m.id === id))
      || (clientId && db.messages.find(m => m.clientId === clientId
          && (m.from === me.phone || m.to === me.phone
            || (m.groupId && db.groups[m.groupId]
              && db.groups[m.groupId].members.includes(me.phone)))));
    if (!msg) return send(res, 404, { error: 'الرسالة غير موجودة' });
    const inGroup = msg.groupId && db.groups[msg.groupId] && db.groups[msg.groupId].members.includes(me.phone);
    if (msg.from !== me.phone && msg.to !== me.phone && !inGroup)
      return send(res, 403, { error: 'غير مسموح' });
    let revealedBody;
    if (action === 'react') {
      msg.reactions = msg.reactions || {};
      if (emoji) msg.reactions[me.phone] = String(emoji).slice(0, 8);
      else delete msg.reactions[me.phone];
    } else if (action === 'edit') {
      if (msg.from !== me.phone) return send(res, 403, { error: 'تقدر تعدّل رسائلك بس' });
      if ((msg.kind !== 'text' && msg.kind !== 'image') || msg.deletedForAll
          || msg.viewOnce || String(msg.clientId || '').startsWith('call-'))
        return send(res, 400, { error: 'تقدر تعدّل النصوص وشرح الصور بس' });
      // تعديل الرسائل في أي وقت من غير حد زمني (بيبان «معدّلة»)
      if (msg.kind === 'text' && !String(body || '').trim())
        return send(res, 400, { error: 'الرسالة فاضية' });
      msg.body = String(body).slice(0, 4000); msg.editedAt = Date.now();
    } else if (action === 'deleteForAll') {
      if (msg.from !== me.phone) return send(res, 403, { error: 'تقدر تحذف رسائلك بس عند الكل' });
      const deletedBody = String(msg.body || '');
      msg.deletedForAll = true; msg.body = ''; msg.media = ''; msg.thumb = '';
      msg.extra = ''; msg.reactions = {}; msg.pollVotes = {};
      msg.mentions = []; msg.replyTo = null;
      // اقتباس الرد اللي نصه هو نص الرسالة المحذوفة نفسه في نفس
      // المحادثة يتمسح، من غير لمس اقتباسات رسائل تانية
      {
        for (const other of db.messages) {
          if (other.id === msg.id || !other.replyTo
              || other.ts < msg.ts) continue;
          const quoteMatches = (other.replyTo.clientId
              && other.replyTo.clientId === msg.clientId)
            || (!other.replyTo.clientId && deletedBody
              && other.replyTo.body === deletedBody.slice(0, 300));
          if (!quoteMatches) continue;
          const sameChat = msg.groupId
            ? other.groupId === msg.groupId
            : !other.groupId
              && ((other.from === msg.from && other.to === msg.to)
                || (other.from === msg.to && other.to === msg.from));
          if (sameChat) { other.replyTo = null; other.seq = ++db.seq; }
        }
      }
    } else if (action === 'vote') {
      if (msg.kind !== 'poll') return send(res, 400, { error: 'الرسالة مش استطلاع رأي' });
      const idx = parseInt(optionIndex, 10);
      if (!Number.isInteger(idx) || idx < 0)
        return send(res, 400, { error: 'اختيار غير صحيح' });
      msg.pollVotes = msg.pollVotes || {};
      msg.pollVotes[me.phone] = idx;
    } else if (action === 'voicePlayed') {
      if (msg.kind !== 'voice') return send(res, 400, { error: 'الرسالة مش صوتية' });
      if (msg.from === me.phone) return send(res, 200, { ok: true, hidden: false });
      const secret = (__body22.secretVoice === true)
        || (me.privacy && me.privacy.hideVoicePlayed);
      if (secret) return send(res, 200, { ok: true, hidden: true });
      msg.playedBy = msg.playedBy || [];
      if (!msg.playedBy.includes(me.phone)) msg.playedBy.push(me.phone);
      msg.readBy = msg.readBy || [];
      if (!msg.readBy.includes(me.phone)) msg.readBy.push(me.phone);
      if (!msg.groupId && !msg.readAt) msg.readAt = Date.now();
      msg.seq = ++db.seq; save();
      wsNotifyMsgPeers(msg, 'message', me.phone);
      return send(res, 200, { ok: true, hidden: false, message: pubMessage(msg, me.phone) });
    } else if (action === 'viewOnce') {
      if (!msg.viewOnce)
        return send(res, 400, { error: 'الرسالة دي مش عرض مرة واحدة' });
      if (msg.from === me.phone) return send(res, 403, { error: 'المستلم بس يقدر يفتح الرسالة' });
      msg.viewedOnceBy = msg.viewedOnceBy || [];
      const alreadyOpened = msg.viewedOnceBy.includes(me.phone);
      if (!alreadyOpened) msg.viewedOnceBy.push(me.phone);
      // نص مرة واحدة: بيترجع للمستلم ده مرة واحدة بس في رد الفتح،
      // وبعدها بيتمسح من السيرفر لما الكل يفتح (أو فورًا في الفردي).
      revealedBody = (msg.kind === 'text' && !alreadyOpened)
        ? String(msg.body || '') : '';
      const recipients = msg.groupId && db.groups[msg.groupId]
        ? db.groups[msg.groupId].members.filter(ph => ph !== msg.from)
        : [msg.to];
      if (recipients.length && recipients.every(ph => msg.viewedOnceBy.includes(ph))) {
        msg.viewedOnce = true; msg.media = ''; msg.body = ''; msg.thumb = '';
      }
    } else return send(res, 400, { error: 'إجراء غير معروف' });
    msg.seq = ++db.seq; // عشان التعديل يوصل في المزامنة الجاية
    save();
    wsNotifyMsgPeers(msg, 'message', me.phone);
    const outMsg = { message: pubMessage(msg, me.phone) };
    if (action === 'viewOnce' && typeof revealedBody !== 'undefined')
      outMsg.revealedBody = revealedBody;
    return send(res, 200, outMsg);
  }

  // تحميل ميديا رسالة واحدة (v1.1.5): المزامنة بقت من غير base64،
  // فالعميل بيجيب الميديا هنا مرة واحدة ويحفظها. طرف في المحادثة بس.
  if (p === '/api/messages/media' && req.method === 'GET') {
    const id = url.searchParams.get('id') || '';
    const msg = db.messages.find(m => m.id === id);
    if (!msg) return send(res, 404, { error: 'الرسالة غير موجودة' });
    const inGroup = msg.groupId && db.groups[msg.groupId]
      && db.groups[msg.groupId].members.includes(me.phone);
    if (msg.from !== me.phone && msg.to !== me.phone && !inGroup)
      return send(res, 403, { error: 'غير مسموح' });
    if (msg.from !== me.phone && isBlockedBy(me.phone, msg.from))
      return send(res, 403, { error: 'غير مسموح' });
    if (msg.deletedForAll) return send(res, 200, { media: '', deleted: true });
    if (msg.viewOnce && msg.from !== me.phone) {
      const by = msg.viewedOnceBy || [];
      if (by.includes(me.phone) || (msg.viewedOnce && !msg.media))
        return send(res, 200, { media: '', viewedOnce: true });
    }
    return send(res, 200, { media: msg.media || '', kind: msg.kind });
  }

  if (p === '/api/messages' && req.method === 'GET') {
    pruneExpiredMessages();
    const since = parseInt(url.searchParams.get('since') || '0', 10) || 0;
    const myGroups = Object.values(db.groups).filter(g => g.members.includes(me.phone));
    const myGroupIds = myGroups.map(g => g.id);
    const list = db.messages.filter(m => {
      if (m.seq <= since || isBlockedBy(me.phone, m.from)) return false;
      if (m.to === me.phone || m.from === me.phone) return true;
      if (!myGroupIds.includes(m.groupId)) return false;
      const g = db.groups[m.groupId];
      const sinceTs = (g && g.memberSince && g.memberSince[me.phone]) || 0;
      return m.ts >= sinceTs;
    });
    let changed = false;
    const deliveredSenders = new Set();
    for (const m of list) {
      if (m.from !== me.phone && !(me.privacy && me.privacy.hideDelivered)) {
        m.deliveredBy = m.deliveredBy || [];
        if (!m.deliveredBy.includes(me.phone)) {
          m.deliveredBy.push(me.phone); changed = true; m.seq = ++db.seq;
          deliveredSenders.add(m.from);
        }
        if (!m.groupId && m.to === me.phone && !m.deliveredAt) { m.deliveredAt = Date.now(); changed = true; }
      }
    }
    if (changed) save();
    // الصحين يوصلوا المرسل فورًا (زي الأزرق) بدل انتظار استطلاعه الجاي
    if (deliveredSenders.size) wsNotify([...deliveredSenders], 'delivered');
    // مزامنة خفيفة (v0.9.0): ?lite=1&presence=<peer> — الرسائل الجديدة وحضور
    // الطرف المفتوح بس، من غير صور بروفايل ولا قنوات/مجتمعات/بيانات مجموعات.
    // العميل بيطلب مزامنة كاملة دوريًا للصور والبيانات. من غير lite الرد زي
    // ما هو بالظبط (توافق مع العملاء القدام).
    const lite = url.searchParams.get('lite') === '1';
    const nomedia = url.searchParams.get('nomedia') === '1';
    const pubList = list.map(m => pubMessage(m, me.phone, nomedia));
    const users = {};
    const addUser = ph => { if (ph && db.users[ph]) users[ph] = pubUser(db.users[ph], me); };
    for (const m of list) { addUser(m.from); addUser(m.to); }
    if (db.users['pluschat']) {
      db.users['pluschat'].name = OFFICIAL_NAME;
      addUser('pluschat');
    }
    if (lite) {
      const presenceRaw = String(url.searchParams.get('presence') || '').trim().toLowerCase();
      const presencePeer = presenceRaw === 'pluschat' ? 'pluschat' : normPhone(presenceRaw);
      if (presencePeer && presencePeer !== me.phone) addUser(presencePeer);
      // الصور ما بتتبعتش في الخفيف: العميل بيحتفظ بنسخته المحلية
      for (const u of Object.values(users)) delete u.photo;
      const payload = { messages: pubList, users, groups: [],
        blocked: me.blocked || [], cursor: db.seq, lite: true,
        config: { maintenance: !!(db.settings || {}).maintenance,
          maintenanceMsg: String((db.settings || {}).maintenanceMsg || ''),
          flags: (db.settings || {}).flags || {} } };
      return send(res, 200, payload, { etag: etagOf(JSON.stringify(payload)) });
    }
    for (const g of myGroups) g.members.forEach(addUser);
    const myChannels = Object.values(db.channels)
      .filter(ch => ch.owner === me.phone || (ch.followers || []).includes(me.phone))
      .map(ch => channelSummary(ch, me.phone));
    const myCommunities = Object.values(db.communities)
      .filter(cm => cm.owner === me.phone || (cm.members || []).includes(me.phone))
      .map(cm => communitySummary(cm, me.phone));
    return send(res, 200, { messages: pubList, users, groups: myGroups.map(pubGroup),
      channels: myChannels, communities: myCommunities,
      blocked: me.blocked || [], cursor: db.seq,
      config: { maintenance: !!(db.settings || {}).maintenance,
        maintenanceMsg: String((db.settings || {}).maintenanceMsg || ''),
        flags: (db.settings || {}).flags || {} } });
  }

  if (p === '/api/messages/read' && req.method === 'POST') {
    const __body23 = await readBody(req, res);
    if (__body23.__invalidBody) return;
    const { peerPhone, groupId, secretVoice } = __body23;
    if (me.privacy && me.privacy.hideRead) return send(res, 200, { ok: true, read: 0, hidden: true });
    const peer = normPhone(peerPhone);
    // ذهبي: إخفاء الصح الأزرق حتى الرد — القراءة ما تتسجلش غير لو أنا
    // رديت بعد آخر رسالة واردة في المحادثة دي (فرض من السيرفر نفسه).
    if (me.privacy && me.privacy.hideReadUntilReply) {
      let lastIn = 0, lastOut = 0;
      for (const m of db.messages) {
        const inChat = groupId ? m.groupId === groupId
          : (!m.groupId && ((m.from === peer && m.to === me.phone)
              || (m.from === me.phone && m.to === peer)));
        if (!inChat) continue;
        if (m.from === me.phone) lastOut = Math.max(lastOut, m.ts || 0);
        else lastIn = Math.max(lastIn, m.ts || 0);
      }
      if (lastOut < lastIn)
        return send(res, 200, { ok: true, read: 0, hidden: true, untilReply: true });
    }
    if (groupId && !(db.groups[groupId] && db.groups[groupId].members.includes(me.phone)))
      return send(res, 404, { error: 'المجموعة غير موجودة' });
    let n = 0;
    for (const m of db.messages) {
      const mine = groupId ? (m.groupId === groupId) : (m.to === me.phone && m.from === peer);
      if (mine && m.from !== me.phone
          && !((secretVoice === true || (me.privacy && me.privacy.hideVoicePlayed))
               && m.kind === 'voice')) {
        m.readBy = m.readBy || [];
        if (!m.readBy.includes(me.phone)) { m.readBy.push(me.phone); n++; m.seq = ++db.seq; }
        if (!m.groupId && !m.readAt) { m.readAt = Date.now(); if (!m.deliveredAt) m.deliveredAt = m.readAt; }
      }
    }
    if (n) {
      save();
      if (groupId && db.groups[groupId])
        wsNotify(db.groups[groupId].members.filter(ph => ph !== me.phone), 'read');
      else if (peer) wsNotify([peer], 'read');
    }
    return send(res, 200, { ok: true, read: n });
  }

  return send(res, 404, { error: 'غير موجود' });
}

const server = http.createServer((req, res) => {
  handleRequest(req, res).catch(e => {
    console.error('خطأ غير متوقع في معالجة الطلب:', e && e.stack || e);
    try { if (!res.headersSent) send(res, 500, { error: 'خطأ داخلي في السيرفر' }); }
    catch (ignored) {}
  });
});
server.on('upgrade', (req, socket, head) => {
  try { wsHub.handleUpgrade(req, socket, head); }
  catch (e) { try { socket.destroy(); } catch (e2) {} }
});
(async () => {
  try {
    const loaded = await storage.load();
    db = Object.assign(db, loaded.data);
    const tokensMigrated = normalizeDb();
    migratePhones();
    initE2eeDirectory();
    if (loaded.migrated || tokensMigrated) save();
    server.listen(PORT, () => console.log(
      'Plus Chat server v1.1.0 listening on :' + PORT + ' (storage: ' + storage.mode + ')'));
  } catch (e) {
    // لو قاعدة البيانات مش متاحة ما نشتغلش ببيانات فاضية ونضيّع الناس
    console.error('خطأ فادح: مش قادر أوصل لقاعدة البيانات، السيرفر مش هيشتغل:', e.message);
    process.exit(1);
  }
})();
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, async () => {
    try { wsHub.closeAll(); save(); await storage.flush(); } catch (e) {}
    process.exit(0);
  });
}
