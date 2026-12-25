// بلس شات — سيرفر رسائل بدون مكتبات خارجية (Node.js فقط) — v0.5.0
// محادثات فردية ومجموعات وحالات وصور ورسائل صوتية وتفاعلات وحضور (متصل/بيكتب)
// تشغيل: node server.js   (المنفذ من PORT أو 8787)
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 8787;
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data.json');
const MAX_MEDIA = 2800000; // base64 ≈ ملف ٢MB
const MAX_PHOTO = 120000; // حروف base64 لصورة البروفايل // حروف base64 (~675KB) للصورة/الصوت الواحد
const STATUS_TTL = 24 * 60 * 60 * 1000;
const ADMIN_KEY = process.env.ADMIN_KEY || ''; // من غيره لوحة التحكم مقفولة تماماً

let db = { users: {}, tokens: {}, messages: [], groups: {}, statuses: [], seq: 0,
  channels: {}, channelPosts: [], communities: {} };
try {
  const loaded = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  db = Object.assign(db, loaded);
} catch (e) { /* أول تشغيل */ }
db.groups = db.groups || {}; db.statuses = db.statuses || [];
db.channels = db.channels || {}; db.channelPosts = db.channelPosts || [];
db.communities = db.communities || {}; db.users = db.users || {};
db.tokens = db.tokens || {}; db.messages = db.messages || []; db.seq = db.seq || 0;
// قيم افتراضية للبيانات القديمة (قبل v0.5.0)
for (const u of Object.values(db.users)) { u.photo = u.photo || ''; u.blocked = u.blocked || [];
  u.username = u.username || ''; u.privacy = Object.assign({ lastSeen: 'all', photo: 'all', about: 'all', hideOnline: false,
    freezeLastSeen: false, hideRead: false, hideDelivered: false, hideTyping: false,
    hideRecording: false, hideStatusViews: false }, u.privacy || {}); }
for (const g of Object.values(db.groups)) {
  g.description = g.description || ''; g.photo = g.photo || '';
  g.admins = (g.admins && g.admins.length) ? g.admins : [g.admin];
  if (g.admin && !g.admins.includes(g.admin)) g.admins.unshift(g.admin);
  g.communityId = g.communityId || ''; g.members = g.members || [];
}
for (const st of db.statuses) { st.audience = st.audience || 'all'; st.exceptPhones = st.exceptPhones || []; }
for (const m of db.messages) {
  m.extra = m.extra || ''; m.viewOnce = !!m.viewOnce; m.viewedOnce = !!m.viewedOnce;
  m.disappearSec = m.disappearSec || 0; m.expiresAt = m.expiresAt || null;
  m.pollVotes = m.pollVotes || {};
}

let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      const tmp = DATA_FILE + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(db));
      fs.renameSync(tmp, DATA_FILE);
    } catch (e) { /* قرص مؤقت في الاستضافة المجانية */ }
  }, 100);
}

function send(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Admin-Key',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' });
  res.end(JSON.stringify(obj));
}
function readBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', c => { data += c; if (data.length > 6000000) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(data || '{}')); } catch (e) { resolve({}); } });
  });
}
function authUser(req) {
  const token = (req.headers['authorization'] || '').replace(/^Bearer\s+/i, '');
  const phone = db.tokens[token];
  return phone ? db.users[phone] : null;
}
// توحيد الرقم زي التطبيق بالظبط: أرقام عربية، +20 / 0020 / 20 -> 0...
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
(function migratePhones() {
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
    users[u.phone] = u;
  }
  db.users = users;
  for (const tok of Object.keys(db.tokens)) db.tokens[tok] = cv(db.tokens[tok]);
  for (const m of db.messages) { m.from = cv(m.from); if (m.to) m.to = cv(m.to);
    m.deliveredBy = (m.deliveredBy || []).map(cv); m.readBy = (m.readBy || []).map(cv);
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
  for (const s of db.statuses) { s.phone = cv(s.phone); s.viewers = (s.viewers || []).map(cv);
    s.exceptPhones = (s.exceptPhones || []).map(cv); }
})();
function canSee(viewer, u, field) {
  if (!viewer || viewer.phone === u.phone) return true;
  const mode = (u.privacy && u.privacy[field]) || 'all';
  if (mode === 'all') return true;
  if (mode === 'none') return false;
  // contacts: ناس اتكلمت معاهم أو معاك في مجموعة
  if (db.messages.some(m => (m.from === u.phone && m.to === viewer.phone)
      || (m.from === viewer.phone && m.to === u.phone))) return true;
  return Object.values(db.groups).some(g => g.members.includes(u.phone)
    && g.members.includes(viewer.phone));
}
const pubUser = (u, viewer) => u ? { phone: u.phone, name: u.name,
  username: u.username || '',
  about: canSee(viewer, u, 'about') ? (u.about || '') : '',
  photo: canSee(viewer, u, 'photo') ? (u.photo || '') : '',
  lastSeen: (!viewer || viewer.phone === u.phone) ? (u.lastSeen || 0)
    : (u.privacy && u.privacy.hideOnline) ? 0
    : (u.privacy && u.privacy.freezeLastSeen) ? (u.frozenLastSeen || 0)
    : canSee(viewer, u, 'lastSeen') ? (u.lastSeen || 0) : 0,
  typingTo: (u.privacy && ((u.privacy.hideTyping && !(u.typingTo || '').startsWith('rec:'))
    || (u.privacy.hideRecording && (u.typingTo || '').startsWith('rec:'))))
    ? '' : (u.typingTo || ''),
  typingAt: u.typingAt || 0 } : null;
const pubGroup = g => ({ id: g.id, name: g.name, admin: g.admin, members: g.members,
  description: g.description || '', photo: g.photo || '',
  admins: (g.admins && g.admins.length) ? g.admins : [g.admin],
  communityId: g.communityId || '', createdAt: g.createdAt });
const isGroupAdmin = (g, phone) => g.admin === phone || (g.admins || []).includes(phone);
function channelSummary(ch, mePhone) {
  const posts = db.channelPosts.filter(x => x.channelId === ch.id);
  const last = posts.length ? posts[posts.length - 1] : null;
  return { id: ch.id, name: ch.name, description: ch.description || '', photo: ch.photo || '',
    owner: ch.owner, followers: (ch.followers || []).length,
    following: (ch.followers || []).includes(mePhone), mine: ch.owner === mePhone,
    createdAt: ch.createdAt,
    lastPost: last ? { body: last.body, kind: last.kind, ts: last.ts } : null };
}
function communitySummary(cm, mePhone) {
  return { id: cm.id, name: cm.name, description: cm.description || '', photo: cm.photo || '',
    owner: cm.owner, members: (cm.members || []).length, groupIds: cm.groupIds || [],
    groups: (cm.groupIds || []).filter(id => db.groups[id]).map(id => pubGroup(db.groups[id])),
    mine: cm.owner === mePhone,
    joined: cm.owner === mePhone || (cm.members || []).includes(mePhone),
    createdAt: cm.createdAt };
}
function pruneExpiredMessages() {
  const now = Date.now();
  const before = db.messages.length;
  db.messages = db.messages.filter(m => !(m.expiresAt && m.expiresAt < now));
  if (db.messages.length !== before) save();
}
function isBlockedBy(ownerPhone, otherPhone) {
  const o = db.users[ownerPhone];
  return !!(o && o.blocked && o.blocked.includes(otherPhone));
}
function pruneStatuses() {
  const now = Date.now();
  const before = db.statuses.length;
  db.statuses = db.statuses.filter(s => now - s.ts < STATUS_TTL);
  if (db.statuses.length !== before) save();
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  if (req.method === 'OPTIONS') return send(res, 200, {});
  if (p === '/health') return send(res, 200, { ok: true, app: 'plus-chat', version: '0.5.0',
    users: Object.keys(db.users).length, groups: Object.keys(db.groups).length });

  if (p === '/api/register' && req.method === 'POST') {
    const { phone, name, about, photo, device } = await readBody(req);
    if (photo !== undefined && String(photo).length > MAX_PHOTO)
      return send(res, 413, { error: 'صورة البروفايل كبيرة أوي' });
    const ph = normPhone(phone);
    if (!ph || ph.length < 7) return send(res, 400, { error: 'رقم هاتف غير صحيح' });
    // ملحوظة أمان: تسجيل الدخول برقم الهاتف فقط مناسب للتجربة.
    // قبل النشر العام لازم رمز تحقق OTP برسالة SMS.
    if (!db.users[ph]) {
      const token = crypto.randomBytes(24).toString('hex');
      db.users[ph] = { phone: ph, name: String(name || ph), about: String(about || 'أهلاً! أنا بستخدم بلس شات'),
        createdAt: Date.now(), lastSeen: Date.now(), blocked: [], token,
        photo: photo ? String(photo) : '', username: '', device: String(device || ''),
        privacy: { lastSeen: 'all', photo: 'all', about: 'all' } };
      db.tokens[token] = ph;
    } else {
      if (name) db.users[ph].name = String(name);
      if (about !== undefined) db.users[ph].about = String(about);
      if (photo !== undefined) db.users[ph].photo = String(photo);
      if (!db.users[ph].token) {
        db.users[ph].token = crypto.randomBytes(24).toString('hex');
        db.tokens[db.users[ph].token] = ph;
      }
      if (device) db.users[ph].device = String(device);
      db.users[ph].lastSeen = Date.now();
    }
    save();
    return send(res, 200, { token: db.users[ph].token, user: pubUser(db.users[ph]) });
  }


  // ---------- لوحة تحكم المطوّر ----------
  // حدود الخصوصية: الإدارة بتشوف إحصائيات وحسابات بس، ومفيش أي endpoint
  // بيرجع محتوى رسائل المستخدمين الخاصة.
  if (p.startsWith('/api/admin/')) {
    if (!ADMIN_KEY) return send(res, 503, { error: 'لوحة التحكم غير مفعّلة على السيرفر (ADMIN_KEY غير مضبوط)' });
    const key = req.headers['x-admin-key'] || '';
    if (key !== ADMIN_KEY) return send(res, 401, { error: 'مفتاح المطوّر غير صحيح' });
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
        online: users.filter(u => now - (u.lastSeen || 0) < 2 * 60 * 1000).length,
        active24h: users.filter(u => now - (u.lastSeen || 0) < 24 * 60 * 60 * 1000).length,
        groupList: Object.values(db.groups).map(g => ({ id: g.id, name: g.name,
          members: g.members.length, admin: g.admin })),
        statusList: db.statuses.map(st => ({ id: st.id, phone: st.phone,
          name: db.users[st.phone] ? db.users[st.phone].name : st.phone, ts: st.ts, kind: st.kind }))
      });
    }
    if (p === '/api/admin/users' && req.method === 'GET') {
      const list = Object.values(db.users).map(u => ({ phone: u.phone, name: u.name,
        about: u.about || '', createdAt: u.createdAt || 0, lastSeen: u.lastSeen || 0,
        adminBlocked: !!u.adminBlocked }));
      list.sort((a, b) => b.lastSeen - a.lastSeen);
      return send(res, 200, { users: list });
    }
    if (p === '/api/admin/block-user' && req.method === 'POST') {
      const { phone, blocked } = await readBody(req);
      const u = db.users[normPhone(phone)];
      if (!u) return send(res, 404, { error: 'المستخدم غير موجود' });
      u.adminBlocked = !!blocked;
      save();
      return send(res, 200, { ok: true, phone: u.phone, adminBlocked: u.adminBlocked });
    }
    if (p === '/api/admin/announce' && req.method === 'POST') {
      const { body } = await readBody(req);
      if (!body || !String(body).trim()) return send(res, 400, { error: 'اكتب نص الإعلان' });
      if (!db.users['pluschat']) {
        db.users['pluschat'] = { phone: 'pluschat', name: 'بلس شات الرسمي',
          about: 'الحساب الرسمي لبلس شات', createdAt: now, lastSeen: now, blocked: [], token: '', photo: '' };
      }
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
      save();
      return send(res, 200, { ok: true, sent });
    }
    if (p === '/api/admin/delete-status' && req.method === 'POST') {
      const { id } = await readBody(req);
      db.statuses = db.statuses.filter(st => st.id !== id);
      save();
      return send(res, 200, { ok: true });
    }
    if (p === '/api/admin/delete-group' && req.method === 'POST') {
      const { groupId } = await readBody(req);
      delete db.groups[groupId];
      save();
      return send(res, 200, { ok: true });
    }
    return send(res, 404, { error: 'غير موجود' });
  }

  const me = authUser(req);
  if (!me) return send(res, 401, { error: 'غير مسجل' });
  if (me.adminBlocked) return send(res, 403, { error: 'حسابك محظور من إدارة بلس شات' });
  if (!(me.privacy && me.privacy.freezeLastSeen)) me.lastSeen = Date.now();

  if (p === '/api/profile' && req.method === 'POST') {
    const { name, about, photo, username, privacy } = await readBody(req);
    if (photo !== undefined && String(photo).length > MAX_PHOTO)
      return send(res, 413, { error: 'صورة البروفايل كبيرة أوي' });
    if (username !== undefined) {
      const un = String(username).trim().toLowerCase().replace(/^@/, '');
      if (un && !/^[a-z0-9_]{3,20}$/.test(un))
        return send(res, 400, { error: 'اسم المستخدم: حروف إنجليزي صغيرة وأرقام و_ بس، من ٣ لـ ٢٠' });
      if (un && Object.values(db.users).some(u => u.phone !== me.phone && u.username === un))
        return send(res, 409, { error: 'اسم المستخدم ده مأخوذ، جرّب غيره' });
      me.username = un;
    }
    if (privacy && typeof privacy === 'object') {
      me.privacy = me.privacy || { lastSeen: 'all', photo: 'all', about: 'all' };
      for (const k of ['lastSeen', 'photo', 'about'])
        if (['all', 'contacts', 'none'].includes(privacy[k])) me.privacy[k] = privacy[k];
      for (const k of ['hideOnline', 'freezeLastSeen', 'hideRead', 'hideDelivered',
          'hideTyping', 'hideRecording', 'hideStatusViews'])
        if (typeof privacy[k] === 'boolean') me.privacy[k] = privacy[k];
      if (me.privacy.freezeLastSeen && !me.frozenLastSeen) me.frozenLastSeen = Date.now();
      if (!me.privacy.freezeLastSeen) me.frozenLastSeen = 0;
    }
    if (name) me.name = String(name).slice(0, 60);
    if (about !== undefined) me.about = String(about).slice(0, 140);
    if (photo !== undefined) me.photo = String(photo);
    save();
    return send(res, 200, { user: pubUser(me, me), privacy: me.privacy });
  }

  if (p.startsWith('/api/username/') && req.method === 'GET') {
    const un = decodeURIComponent(p.slice('/api/username/'.length)).toLowerCase().replace(/^@/, '');
    const u = Object.values(db.users).find(x => x.username === un);
    if (!u || u.adminBlocked) return send(res, 404, { error: 'مفيش حد باسم المستخدم ده على بلس شات' });
    return send(res, 200, { user: pubUser(u, me) });
  }

  if (p === '/api/account/sessions' && req.method === 'GET') {
    return send(res, 200, { sessions: [{ device: me.device || 'هذا الجهاز',
      createdAt: me.createdAt || 0, lastSeen: me.lastSeen || 0, current: true }],
      note: 'حسابك شغال على جهاز واحد دلوقتي. ربط أجهزة تانية مرحلة جاية.' });
  }

  if (p === '/api/account/change-number' && req.method === 'POST') {
    const { newPhone } = await readBody(req);
    const np = normPhone(newPhone);
    if (!np || np.length < 7) return send(res, 400, { error: 'رقم هاتف غير صحيح' });
    if (np === me.phone) return send(res, 400, { error: 'ده رقمك الحالي أصلاً' });
    if (db.users[np]) return send(res, 409, { error: 'الرقم الجديد مسجل على بلس شات أصلاً' });
    const old = me.phone;
    const cv = ph => ph === old ? np : ph;
    delete db.users[old];
    me.phone = np;
    me.blocked = (me.blocked || []).map(cv);
    db.users[np] = me;
    for (const tok of Object.keys(db.tokens)) db.tokens[tok] = cv(db.tokens[tok]);
    for (const u of Object.values(db.users)) u.blocked = (u.blocked || []).map(cv);
    for (const m of db.messages) { m.from = cv(m.from); if (m.to) m.to = cv(m.to);
      m.deliveredBy = (m.deliveredBy || []).map(cv); m.readBy = (m.readBy || []).map(cv);
      if (m.reactions) { const r = {}; for (const [k, v] of Object.entries(m.reactions)) r[cv(k)] = v; m.reactions = r; }
      if (m.pollVotes) { const r = {}; for (const [k, v] of Object.entries(m.pollVotes)) r[cv(k)] = v; m.pollVotes = r; } }
    for (const g of Object.values(db.groups)) { g.admin = cv(g.admin);
      g.members = g.members.map(cv); g.admins = (g.admins || [g.admin]).map(cv); }
    for (const ch of Object.values(db.channels)) { ch.owner = cv(ch.owner);
      ch.followers = (ch.followers || []).map(cv); }
    for (const cm of Object.values(db.communities)) { cm.owner = cv(cm.owner);
      cm.members = (cm.members || []).map(cv); }
    for (const s of db.statuses) { s.phone = cv(s.phone);
      s.viewers = (s.viewers || []).map(cv); s.exceptPhones = (s.exceptPhones || []).map(cv); }
    save();
    return send(res, 200, { ok: true, phone: np, user: pubUser(me, me) });
  }

  if (p === '/api/account/delete' && req.method === 'POST') {
    const ph = me.phone;
    delete db.users[ph];
    for (const tok of Object.keys(db.tokens)) if (db.tokens[tok] === ph) delete db.tokens[tok];
    db.statuses = db.statuses.filter(s => s.phone !== ph);
    for (const id of Object.keys(db.channels)) if (db.channels[id].owner === ph) delete db.channels[id];
    db.channelPosts = db.channelPosts.filter(x => db.channels[x.channelId]);
    for (const g of Object.values(db.groups)) {
      g.members = g.members.filter(x => x !== ph);
      g.admins = (g.admins || []).filter(x => x !== ph);
    }
    save();
    return send(res, 200, { ok: true });
  }

  if (p === '/api/presence' && req.method === 'POST') {
    const { typingTo } = await readBody(req);
    let tt = typingTo ? String(typingTo) : '';
    if (me.privacy && me.privacy.hideTyping && !tt.startsWith('rec:')) tt = '';
    if (me.privacy && me.privacy.hideRecording && tt.startsWith('rec:')) tt = '';
    me.typingTo = tt;
    me.typingAt = Date.now();
    return send(res, 200, { ok: true });
  }

  if (p === '/api/block' && req.method === 'POST') {
    const { phone, blocked } = await readBody(req);
    const ph = normPhone(phone);
    me.blocked = me.blocked || [];
    if (blocked && !me.blocked.includes(ph)) me.blocked.push(ph);
    if (!blocked) me.blocked = me.blocked.filter(x => x !== ph);
    save();
    return send(res, 200, { ok: true, blocked: me.blocked });
  }

  // بحث جهات الاتصال: المستخدم بيبعت أرقام عنده أصلاً، وبنرجع مين مسجل بس
  // (من غير تخزين قائمة جهات الاتصال). لازم تسجيل دخول، وبحد أقصى ٥٠٠ رقم.
  if (p === '/api/contacts/lookup' && req.method === 'POST') {
    const { phones } = await readBody(req);
    if (!Array.isArray(phones)) return send(res, 400, { error: 'phones لازم تكون قائمة' });
    const seen = new Set();
    const results = [];
    for (const raw of phones.slice(0, 500)) {
      const ph = normPhone(raw);
      if (!ph || ph.length < 7 || seen.has(ph)) continue;
      seen.add(ph);
      const u = db.users[ph];
      results.push(u && !u.adminBlocked
        ? { phone: ph, registered: true, name: u.name, username: u.username || '',
          about: canSee(me, u, 'about') ? (u.about || '') : '',
          photo: canSee(me, u, 'photo') ? (u.photo || '') : '' }
        : { phone: ph, registered: false });
    }
    return send(res, 200, { results });
  }

  if (p.startsWith('/api/users/') && req.method === 'GET') {
    const ph = normPhone(decodeURIComponent(p.slice('/api/users/'.length)));
    const u = db.users[ph];
    if (!u) return send(res, 404, { error: 'المستخدم غير موجود على بلس شات بعد' });
    return send(res, 200, { user: pubUser(u, me) });
  }

  if (p === '/api/online' && req.method === 'GET') {
    const now = Date.now();
    const list = Object.values(db.users)
      .filter(u => u.phone !== me.phone && u.phone !== 'pluschat' && !u.adminBlocked
        && now - (u.lastSeen || 0) < 2 * 60 * 1000
        && !(u.privacy && (u.privacy.hideOnline || u.privacy.freezeLastSeen)))
      .map(u => pubUser(u, me));
    return send(res, 200, { online: list });
  }

  // ---------- المجموعات ----------
  if (p === '/api/groups' && req.method === 'POST') {
    const { name, members, description } = await readBody(req);
    if (!name || !String(name).trim()) return send(res, 400, { error: 'اكتب اسم المجموعة' });
    const mem = [me.phone];
    for (const m of (members || [])) {
      const ph = normPhone(m);
      if (ph && db.users[ph] && !mem.includes(ph)) mem.push(ph);
    }
    if (mem.length < 2) return send(res, 400, { error: 'ضيف عضو واحد على الأقل مسجل على بلس شات' });
    const g = { id: 'g' + crypto.randomBytes(8).toString('hex'), name: String(name).slice(0, 80),
      admin: me.phone, members: mem, createdAt: Date.now(),
      description: String(description || '').slice(0, 500), photo: '',
      admins: [me.phone], communityId: '' };
    db.groups[g.id] = g;
    save();
    return send(res, 200, { group: pubGroup(g) });
  }
  if (p === '/api/groups/add' && req.method === 'POST') {
    const { groupId, phone } = await readBody(req);
    const g = db.groups[groupId];
    if (!g || !g.members.includes(me.phone)) return send(res, 404, { error: 'المجموعة غير موجودة' });
    const ph = normPhone(phone);
    if (!db.users[ph]) return send(res, 404, { error: 'العضو غير مسجل على بلس شات بعد' });
    if (!g.members.includes(ph)) g.members.push(ph);
    save();
    return send(res, 200, { group: pubGroup(g) });
  }
  if (p === '/api/groups/leave' && req.method === 'POST') {
    const { groupId } = await readBody(req);
    const g = db.groups[groupId];
    if (g) { g.members = g.members.filter(x => x !== me.phone); save(); }
    return send(res, 200, { ok: true });
  }


  if (p === '/api/groups/update' && req.method === 'POST') {
    const b = await readBody(req);
    const g = db.groups[b.groupId];
    if (!g || !g.members.includes(me.phone)) return send(res, 404, { error: 'المجموعة غير موجودة' });
    const adminFields = ['name', 'description', 'photo', 'addAdmin', 'removeAdmin', 'removeMember'];
    if (adminFields.some(f => b[f] !== undefined) && !isGroupAdmin(g, me.phone))
      return send(res, 403, { error: 'لازم تكون مشرف في المجموعة' });
    g.admins = (g.admins && g.admins.length) ? g.admins : [g.admin];
    if (b.removeMember !== undefined && normPhone(b.removeMember) === g.admin)
      return send(res, 403, { error: 'مش ممكن إزالة منشئ المجموعة' });
    if (b.removeAdmin !== undefined && normPhone(b.removeAdmin) === g.admin)
      return send(res, 403, { error: 'مش ممكن إزالة إشراف منشئ المجموعة' });
    if (b.name !== undefined && String(b.name).trim()) g.name = String(b.name).slice(0, 80);
    if (b.description !== undefined) g.description = String(b.description).slice(0, 500);
    if (b.photo !== undefined) g.photo = String(b.photo);
    if (b.addAdmin !== undefined) {
      const ph = normPhone(b.addAdmin);
      if (!db.users[ph]) return send(res, 404, { error: 'العضو غير مسجل على بلس شات بعد' });
      if (!g.members.includes(ph)) g.members.push(ph);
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
    save();
    return send(res, 200, { group: pubGroup(g) });
  }

  // ---------- القنوات ----------

  if (p === '/api/channels' && req.method === 'POST') {
    const { name, description, photo } = await readBody(req);
    if (!name || !String(name).trim()) return send(res, 400, { error: 'اكتب اسم القناة' });
    const ch = { id: 'ch' + crypto.randomBytes(8).toString('hex'),
      name: String(name).slice(0, 80), description: String(description || '').slice(0, 500),
      photo: photo ? String(photo) : '', owner: me.phone, followers: [me.phone],
      createdAt: Date.now() };
    db.channels[ch.id] = ch;
    save();
    return send(res, 200, { channel: channelSummary(ch, me.phone) });
  }
  if (p === '/api/channels' && req.method === 'GET') {
    const list = Object.values(db.channels).map(ch => channelSummary(ch, me.phone));
    list.sort((a, b) => b.createdAt - a.createdAt);
    return send(res, 200, { channels: list });
  }
  if (p === '/api/channels/follow' && req.method === 'POST') {
    const { channelId, follow } = await readBody(req);
    const ch = db.channels[channelId];
    if (!ch) return send(res, 404, { error: 'القناة غير موجودة' });
    ch.followers = ch.followers || [];
    if (follow && !ch.followers.includes(me.phone)) ch.followers.push(me.phone);
    if (!follow) ch.followers = ch.followers.filter(x => x !== me.phone);
    save();
    return send(res, 200, { channel: channelSummary(ch, me.phone) });
  }
  if (p === '/api/channels/post' && req.method === 'POST') {
    const { channelId, body, media } = await readBody(req);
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
    return send(res, 200, { post });
  }
  if (p === '/api/channels/posts' && req.method === 'GET') {
    const ch = db.channels[url.searchParams.get('channelId') || ''];
    if (!ch) return send(res, 404, { error: 'القناة غير موجودة' });
    const posts = db.channelPosts.filter(x => x.channelId === ch.id)
      .map(x => Object.assign({}, x, { reactions: x.reactions || {} }));
    return send(res, 200, { posts, channel: channelSummary(ch, me.phone) });
  }
  if (p === '/api/channels/react' && req.method === 'POST') {
    const { postId, emoji } = await readBody(req);
    const post = db.channelPosts.find(x => x.id === postId);
    if (!post) return send(res, 404, { error: 'المنشور غير موجود' });
    post.reactions = post.reactions || {};
    if (emoji) post.reactions[me.phone] = String(emoji).slice(0, 8);
    else delete post.reactions[me.phone];
    save();
    return send(res, 200, { post });
  }
  if (p === '/api/channels/delete' && req.method === 'POST') {
    const { channelId } = await readBody(req);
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
    const { name, description, photo, groupIds } = await readBody(req);
    if (!name || !String(name).trim()) return send(res, 400, { error: 'اكتب اسم المجتمع' });
    const cm = { id: 'cm' + crypto.randomBytes(8).toString('hex'),
      name: String(name).slice(0, 80), description: String(description || '').slice(0, 500),
      photo: photo ? String(photo) : '', owner: me.phone, members: [me.phone],
      groupIds: [], createdAt: Date.now() };
    for (const gid of (Array.isArray(groupIds) ? groupIds : [])) {
      const g = db.groups[gid];
      if (g && g.members.includes(me.phone) && !cm.groupIds.includes(gid)) {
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
    const list = Object.values(db.communities).map(cm => communitySummary(cm, me.phone));
    return send(res, 200, { communities: list });
  }
  if (p === '/api/communities/add-group' && req.method === 'POST') {
    const { communityId, groupId } = await readBody(req);
    const cm = db.communities[communityId];
    if (!cm) return send(res, 404, { error: 'المجتمع غير موجود' });
    if (cm.owner !== me.phone) return send(res, 403, { error: 'صاحب المجتمع بس يقدر يضيف مجموعات' });
    const g = db.groups[groupId];
    if (!g || !g.members.includes(me.phone)) return send(res, 404, { error: 'المجموعة غير موجودة' });
    if (!cm.groupIds.includes(groupId)) cm.groupIds.push(groupId);
    g.communityId = cm.id;
    save();
    return send(res, 200, { community: communitySummary(cm, me.phone) });
  }
  if (p === '/api/communities/join' && req.method === 'POST') {
    const { communityId } = await readBody(req);
    const cm = db.communities[communityId];
    if (!cm) return send(res, 404, { error: 'المجتمع غير موجود' });
    cm.members = cm.members || [];
    if (!cm.members.includes(me.phone)) cm.members.push(me.phone);
    for (const gid of (cm.groupIds || [])) {
      const g = db.groups[gid];
      if (g && !g.members.includes(me.phone)) g.members.push(me.phone);
    }
    save();
    return send(res, 200, { community: communitySummary(cm, me.phone) });
  }

  // ---------- الحالات ----------
  if (p === '/api/status' && req.method === 'POST') {
    const { kind, text, media, audience, exceptPhones } = await readBody(req);
    if (media && String(media).length > MAX_MEDIA) return send(res, 413, { error: 'الصورة كبيرة أوي' });
    if (!text && !media) return send(res, 400, { error: 'اكتب حالة أو اختار صورة' });
    const s = { id: crypto.randomBytes(8).toString('hex'), phone: me.phone,
      kind: media ? 'image' : 'text', text: String(text || '').slice(0, 500),
      media: media ? String(media) : '', ts: Date.now(), viewers: [],
      audience: audience === 'except' ? 'except' : 'all',
      exceptPhones: (Array.isArray(exceptPhones) ? exceptPhones : [])
        .slice(0, 500).map(normPhone).filter(Boolean) };
    db.statuses.push(s);
    pruneStatuses(); save();
    return send(res, 200, { status: s });
  }
  if (p === '/api/status' && req.method === 'GET') {
    pruneStatuses();
    const list = db.statuses.filter(s => !isBlockedBy(me.phone, s.phone) &&
        !(s.audience === 'except' && s.phone !== me.phone &&
          (s.exceptPhones || []).includes(me.phone)))
      .map(s => Object.assign({}, s, { audience: s.audience || 'all',
        name: db.users[s.phone] ? db.users[s.phone].name : s.phone }));
    return send(res, 200, { statuses: list });
  }
  if (p === '/api/status/view' && req.method === 'POST') {
    const { id } = await readBody(req);
    const s = db.statuses.find(x => x.id === id);
    if (s && s.phone !== me.phone && !(me.privacy && me.privacy.hideStatusViews)
        && !s.viewers.includes(me.phone)) { s.viewers.push(me.phone); save(); }
    return send(res, 200, { ok: true });
  }

  // ---------- الرسائل ----------
  if (p === '/api/messages' && req.method === 'POST') {
    const b = await readBody(req);
    const { clientId, body, kind, media, replyTo, forwarded, groupId,
      extra, viewOnce, disappearSec } = b;
    const to = normPhone(b.toPhone);
    const k = ['text', 'image', 'voice', 'video', 'document', 'location',
      'contact', 'poll', 'sticker'].includes(kind) ? kind : 'text';
    if (!clientId || (!to && !groupId)) return send(res, 400, { error: 'بيانات ناقصة' });
    if (k === 'text' && !body) return send(res, 400, { error: 'بيانات ناقصة' });
    if (media && String(media).length > MAX_MEDIA) return send(res, 413, { error: 'الملف كبير أوي (الحد حوالي ٢MB)' });
    let group = null;
    if (groupId) {
      group = db.groups[groupId];
      if (!group || !group.members.includes(me.phone)) return send(res, 404, { error: 'المجموعة غير موجودة' });
    } else {
      if (!db.users[to]) return send(res, 404, { error: 'المستلم غير مسجل على بلس شات بعد' });
      if (isBlockedBy(to, me.phone)) return send(res, 403, { error: 'مش قادر تبعت للمستخدم ده' });
      if (isBlockedBy(me.phone, to)) return send(res, 403, { error: 'انت حاظر المستخدم ده، فك الحظر الأول' });
    }
    let msg = db.messages.find(m => m.from === me.phone && m.clientId === clientId);
    if (!msg) {
      const ts = Date.now();
      const dSec = parseInt(disappearSec, 10) || 0;
      msg = { id: crypto.randomBytes(8).toString('hex'), seq: ++db.seq, clientId,
        from: me.phone, to: group ? '' : to, groupId: group ? group.id : '',
        kind: k, body: String(body || '').slice(0, 4000),
        media: media ? String(media) : '',
        replyTo: replyTo && replyTo.body ? { body: String(replyTo.body).slice(0, 300),
          from: String(replyTo.from || '') } : null,
        forwarded: !!forwarded, reactions: {}, editedAt: null, deletedForAll: false,
        ts, deliveredAt: null, readAt: null, deliveredBy: [], readBy: [],
        extra: (typeof extra === 'string' ? extra
          : (extra === undefined || extra === null ? '' : JSON.stringify(extra))).slice(0, 4000),
        viewOnce: !!viewOnce, viewedOnce: false,
        disappearSec: dSec > 0 ? dSec : 0,
        expiresAt: dSec > 0 ? ts + dSec * 1000 : null, pollVotes: {} };
      db.messages.push(msg);
      save();
    }
    return send(res, 200, { message: msg });
  }

  if (p === '/api/messages/action' && req.method === 'POST') {
    const { id, clientId, action, emoji, body, optionIndex } = await readBody(req);
    const msg = db.messages.find(m => (id && m.id === id) || (clientId && m.clientId === clientId));
    if (!msg) return send(res, 404, { error: 'الرسالة غير موجودة' });
    const inGroup = msg.groupId && db.groups[msg.groupId] && db.groups[msg.groupId].members.includes(me.phone);
    if (msg.from !== me.phone && msg.to !== me.phone && !inGroup)
      return send(res, 403, { error: 'غير مسموح' });
    if (action === 'react') {
      msg.reactions = msg.reactions || {};
      if (emoji) msg.reactions[me.phone] = String(emoji).slice(0, 8);
      else delete msg.reactions[me.phone];
    } else if (action === 'edit') {
      if (msg.from !== me.phone) return send(res, 403, { error: 'تقدر تعدّل رسائلك بس' });
      msg.body = String(body || '').slice(0, 4000); msg.editedAt = Date.now();
    } else if (action === 'deleteForAll') {
      if (msg.from !== me.phone) return send(res, 403, { error: 'تقدر تحذف رسائلك بس عند الكل' });
      msg.deletedForAll = true; msg.body = ''; msg.media = '';
    } else if (action === 'vote') {
      if (msg.kind !== 'poll') return send(res, 400, { error: 'الرسالة مش استطلاع رأي' });
      const idx = parseInt(optionIndex, 10);
      if (!Number.isInteger(idx) || idx < 0)
        return send(res, 400, { error: 'اختيار غير صحيح' });
      msg.pollVotes = msg.pollVotes || {};
      msg.pollVotes[me.phone] = idx;
    } else if (action === 'viewOnce') {
      if (msg.from === me.phone) return send(res, 403, { error: 'المستلم بس يقدر يفتح الرسالة' });
      msg.viewedOnce = true; msg.media = ''; msg.body = '';
    } else return send(res, 400, { error: 'إجراء غير معروف' });
    msg.seq = ++db.seq; // عشان التعديل يوصل في المزامنة الجاية
    save();
    return send(res, 200, { message: msg });
  }

  if (p === '/api/messages' && req.method === 'GET') {
    pruneExpiredMessages();
    const since = parseInt(url.searchParams.get('since') || '0', 10) || 0;
    const myGroups = Object.values(db.groups).filter(g => g.members.includes(me.phone));
    const myGroupIds = myGroups.map(g => g.id);
    const list = db.messages.filter(m => m.seq > since &&
      (m.to === me.phone || m.from === me.phone || myGroupIds.includes(m.groupId)) &&
      !isBlockedBy(me.phone, m.from));
    let changed = false;
    for (const m of list) {
      if (m.from !== me.phone && !(me.privacy && me.privacy.hideDelivered)) {
        m.deliveredBy = m.deliveredBy || [];
        if (!m.deliveredBy.includes(me.phone)) { m.deliveredBy.push(me.phone); changed = true; }
        if (!m.groupId && m.to === me.phone && !m.deliveredAt) { m.deliveredAt = Date.now(); changed = true; }
      }
    }
    if (changed) save();
    const users = {};
    const addUser = ph => { if (ph && db.users[ph]) users[ph] = pubUser(db.users[ph], me); };
    for (const m of list) { addUser(m.from); addUser(m.to); }
    for (const g of myGroups) g.members.forEach(addUser);
    const myChannels = Object.values(db.channels)
      .filter(ch => ch.owner === me.phone || (ch.followers || []).includes(me.phone))
      .map(ch => channelSummary(ch, me.phone));
    const myCommunities = Object.values(db.communities)
      .filter(cm => cm.owner === me.phone || (cm.members || []).includes(me.phone))
      .map(cm => communitySummary(cm, me.phone));
    return send(res, 200, { messages: list, users, groups: myGroups.map(pubGroup),
      channels: myChannels, communities: myCommunities,
      blocked: me.blocked || [], cursor: db.seq });
  }

  if (p === '/api/messages/read' && req.method === 'POST') {
    const { peerPhone, groupId } = await readBody(req);
    if (me.privacy && me.privacy.hideRead) return send(res, 200, { ok: true, read: 0, hidden: true });
    const peer = normPhone(peerPhone);
    let n = 0;
    for (const m of db.messages) {
      const mine = groupId ? (m.groupId === groupId) : (m.to === me.phone && m.from === peer);
      if (mine && m.from !== me.phone) {
        m.readBy = m.readBy || [];
        if (!m.readBy.includes(me.phone)) { m.readBy.push(me.phone); n++; }
        if (!m.groupId && !m.readAt) m.readAt = Date.now();
      }
    }
    if (n) save();
    return send(res, 200, { ok: true, read: n });
  }

  return send(res, 404, { error: 'غير موجود' });
});

server.listen(PORT, () => console.log('Plus Chat server v0.5.0 listening on :' + PORT));
