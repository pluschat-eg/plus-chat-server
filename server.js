// بلس شات — سيرفر رسائل بدون مكتبات خارجية (Node.js فقط) — v0.3.0
// محادثات فردية ومجموعات وحالات وصور ورسائل صوتية وتفاعلات وحضور (متصل/بيكتب)
// تشغيل: node server.js   (المنفذ من PORT أو 8787)
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 8787;
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data.json');
const MAX_MEDIA = 900000; // حروف base64 (~675KB) للصورة/الصوت الواحد
const STATUS_TTL = 24 * 60 * 60 * 1000;
const ADMIN_KEY = process.env.ADMIN_KEY || ''; // من غيره لوحة التحكم مقفولة تماماً

let db = { users: {}, tokens: {}, messages: [], groups: {}, statuses: [], seq: 0 };
try {
  const loaded = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  db = Object.assign(db, loaded);
} catch (e) { /* أول تشغيل */ }
db.groups = db.groups || {}; db.statuses = db.statuses || [];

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
    req.on('data', c => { data += c; if (data.length > 3000000) req.destroy(); });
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
    if (m.reactions) { const r = {}; for (const [k, v] of Object.entries(m.reactions)) r[cv(k)] = v; m.reactions = r; } }
  for (const g of Object.values(db.groups)) { g.admin = cv(g.admin); g.members = g.members.map(cv); }
  for (const s of db.statuses) { s.phone = cv(s.phone); s.viewers = (s.viewers || []).map(cv); }
})();
const pubUser = u => u ? { phone: u.phone, name: u.name, about: u.about || '',
  lastSeen: u.lastSeen || 0, typingTo: u.typingTo || '', typingAt: u.typingAt || 0 } : null;
const pubGroup = g => ({ id: g.id, name: g.name, admin: g.admin, members: g.members, createdAt: g.createdAt });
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
  if (p === '/health') return send(res, 200, { ok: true, app: 'plus-chat', version: '0.3.0',
    users: Object.keys(db.users).length, groups: Object.keys(db.groups).length });

  if (p === '/api/register' && req.method === 'POST') {
    const { phone, name, about } = await readBody(req);
    const ph = normPhone(phone);
    if (!ph || ph.length < 7) return send(res, 400, { error: 'رقم هاتف غير صحيح' });
    // ملحوظة أمان: تسجيل الدخول برقم الهاتف فقط مناسب للتجربة.
    // قبل النشر العام لازم رمز تحقق OTP برسالة SMS.
    if (!db.users[ph]) {
      const token = crypto.randomBytes(24).toString('hex');
      db.users[ph] = { phone: ph, name: String(name || ph), about: String(about || 'أهلاً! أنا بستخدم بلس شات'),
        createdAt: Date.now(), lastSeen: Date.now(), blocked: [], token };
      db.tokens[token] = ph;
    } else {
      if (name) db.users[ph].name = String(name);
      if (about !== undefined) db.users[ph].about = String(about);
      if (!db.users[ph].token) {
        db.users[ph].token = crypto.randomBytes(24).toString('hex');
        db.tokens[db.users[ph].token] = ph;
      }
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
          about: 'الحساب الرسمي لبلس شات', createdAt: now, lastSeen: now, blocked: [], token: '' };
      }
      let sent = 0;
      for (const u of Object.values(db.users)) {
        if (u.phone === 'pluschat' || u.adminBlocked) continue;
        db.messages.push({ id: crypto.randomBytes(8).toString('hex'), seq: ++db.seq,
          clientId: 'ann-' + crypto.randomBytes(8).toString('hex'),
          from: 'pluschat', to: u.phone, groupId: '', kind: 'text',
          body: String(body).slice(0, 4000), media: '', replyTo: null, forwarded: false,
          reactions: {}, editedAt: null, deletedForAll: false, ts: now,
          deliveredAt: null, readAt: null, deliveredBy: [], readBy: [] });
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
  me.lastSeen = Date.now();

  if (p === '/api/profile' && req.method === 'POST') {
    const { name, about } = await readBody(req);
    if (name) me.name = String(name).slice(0, 60);
    if (about !== undefined) me.about = String(about).slice(0, 140);
    save();
    return send(res, 200, { user: pubUser(me) });
  }

  if (p === '/api/presence' && req.method === 'POST') {
    const { typingTo } = await readBody(req);
    me.typingTo = typingTo ? String(typingTo) : '';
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
        ? { phone: ph, registered: true, name: u.name, about: u.about || '' }
        : { phone: ph, registered: false });
    }
    return send(res, 200, { results });
  }

  if (p.startsWith('/api/users/') && req.method === 'GET') {
    const ph = normPhone(decodeURIComponent(p.slice('/api/users/'.length)));
    const u = db.users[ph];
    if (!u) return send(res, 404, { error: 'المستخدم غير موجود على بلس شات بعد' });
    return send(res, 200, { user: pubUser(u) });
  }

  // ---------- المجموعات ----------
  if (p === '/api/groups' && req.method === 'POST') {
    const { name, members } = await readBody(req);
    if (!name || !String(name).trim()) return send(res, 400, { error: 'اكتب اسم المجموعة' });
    const mem = [me.phone];
    for (const m of (members || [])) {
      const ph = normPhone(m);
      if (ph && db.users[ph] && !mem.includes(ph)) mem.push(ph);
    }
    if (mem.length < 2) return send(res, 400, { error: 'ضيف عضو واحد على الأقل مسجل على بلس شات' });
    const g = { id: 'g' + crypto.randomBytes(8).toString('hex'), name: String(name).slice(0, 80),
      admin: me.phone, members: mem, createdAt: Date.now() };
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

  // ---------- الحالات ----------
  if (p === '/api/status' && req.method === 'POST') {
    const { kind, text, media } = await readBody(req);
    if (media && String(media).length > MAX_MEDIA) return send(res, 413, { error: 'الصورة كبيرة أوي' });
    if (!text && !media) return send(res, 400, { error: 'اكتب حالة أو اختار صورة' });
    const s = { id: crypto.randomBytes(8).toString('hex'), phone: me.phone,
      kind: media ? 'image' : 'text', text: String(text || '').slice(0, 500),
      media: media ? String(media) : '', ts: Date.now(), viewers: [] };
    db.statuses.push(s);
    pruneStatuses(); save();
    return send(res, 200, { status: s });
  }
  if (p === '/api/status' && req.method === 'GET') {
    pruneStatuses();
    const list = db.statuses.filter(s => !isBlockedBy(me.phone, s.phone))
      .map(s => Object.assign({}, s, { name: db.users[s.phone] ? db.users[s.phone].name : s.phone }));
    return send(res, 200, { statuses: list });
  }
  if (p === '/api/status/view' && req.method === 'POST') {
    const { id } = await readBody(req);
    const s = db.statuses.find(x => x.id === id);
    if (s && s.phone !== me.phone && !s.viewers.includes(me.phone)) { s.viewers.push(me.phone); save(); }
    return send(res, 200, { ok: true });
  }

  // ---------- الرسائل ----------
  if (p === '/api/messages' && req.method === 'POST') {
    const b = await readBody(req);
    const { clientId, body, kind, media, replyTo, forwarded, groupId } = b;
    const to = normPhone(b.toPhone);
    const k = ['text', 'image', 'voice'].includes(kind) ? kind : 'text';
    if (!clientId || (!to && !groupId)) return send(res, 400, { error: 'بيانات ناقصة' });
    if (k === 'text' && !body) return send(res, 400, { error: 'بيانات ناقصة' });
    if (media && String(media).length > MAX_MEDIA) return send(res, 413, { error: 'الملف كبير أوي (الحد حوالي ٦٥٠KB)' });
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
      msg = { id: crypto.randomBytes(8).toString('hex'), seq: ++db.seq, clientId,
        from: me.phone, to: group ? '' : to, groupId: group ? group.id : '',
        kind: k, body: String(body || '').slice(0, 4000),
        media: media ? String(media) : '',
        replyTo: replyTo && replyTo.body ? { body: String(replyTo.body).slice(0, 300),
          from: String(replyTo.from || '') } : null,
        forwarded: !!forwarded, reactions: {}, editedAt: null, deletedForAll: false,
        ts: Date.now(), deliveredAt: null, readAt: null, deliveredBy: [], readBy: [] };
      db.messages.push(msg);
      save();
    }
    return send(res, 200, { message: msg });
  }

  if (p === '/api/messages/action' && req.method === 'POST') {
    const { id, clientId, action, emoji, body } = await readBody(req);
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
    } else return send(res, 400, { error: 'إجراء غير معروف' });
    msg.seq = ++db.seq; // عشان التعديل يوصل في المزامنة الجاية
    save();
    return send(res, 200, { message: msg });
  }

  if (p === '/api/messages' && req.method === 'GET') {
    const since = parseInt(url.searchParams.get('since') || '0', 10) || 0;
    const myGroups = Object.values(db.groups).filter(g => g.members.includes(me.phone));
    const myGroupIds = myGroups.map(g => g.id);
    const list = db.messages.filter(m => m.seq > since &&
      (m.to === me.phone || m.from === me.phone || myGroupIds.includes(m.groupId)) &&
      !isBlockedBy(me.phone, m.from));
    let changed = false;
    for (const m of list) {
      if (m.from !== me.phone) {
        m.deliveredBy = m.deliveredBy || [];
        if (!m.deliveredBy.includes(me.phone)) { m.deliveredBy.push(me.phone); changed = true; }
        if (!m.groupId && m.to === me.phone && !m.deliveredAt) { m.deliveredAt = Date.now(); changed = true; }
      }
    }
    if (changed) save();
    const users = {};
    const addUser = ph => { if (ph && db.users[ph]) users[ph] = pubUser(db.users[ph]); };
    for (const m of list) { addUser(m.from); addUser(m.to); }
    for (const g of myGroups) g.members.forEach(addUser);
    return send(res, 200, { messages: list, users, groups: myGroups.map(pubGroup),
      blocked: me.blocked || [], cursor: db.seq });
  }

  if (p === '/api/messages/read' && req.method === 'POST') {
    const { peerPhone, groupId } = await readBody(req);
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

server.listen(PORT, () => console.log('Plus Chat server v0.3.0 listening on :' + PORT));
