// بلس شات — سيرفر رسائل بسيط بدون أي مكتبات خارجية (Node.js فقط)
// تشغيل: node server.js   (المنفذ من PORT أو 8787)
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 8787;
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data.json');

let db = { users: {}, tokens: {}, messages: [], seq: 0 };
try { db = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } catch (e) { /* أول تشغيل */ }

let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const tmp = DATA_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(db));
    fs.renameSync(tmp, DATA_FILE);
  }, 100);
}

function send(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', c => { data += c; if (data.length > 1e6) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(data || '{}')); } catch (e) { resolve({}); } });
  });
}
function authUser(req) {
  const h = req.headers['authorization'] || '';
  const token = h.replace(/^Bearer\s+/i, '');
  const phone = db.tokens[token];
  return phone ? db.users[phone] : null;
}
const normPhone = p => String(p || '').replace(/[\s\-()]/g, '');

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  if (req.method === 'OPTIONS') return send(res, 200, {});
  if (p === '/health') return send(res, 200, { ok: true, app: 'plus-chat', users: Object.keys(db.users).length });

  if (p === '/api/register' && req.method === 'POST') {
    const { phone, name } = await readBody(req);
    const ph = normPhone(phone);
    if (!ph || ph.length < 7) return send(res, 400, { error: 'رقم هاتف غير صحيح' });
    // ملحوظة أمان: تسجيل الدخول برقم الهاتف فقط مناسب للتجربة الأولى.
    // قبل النشر العام لازم رمز تحقق OTP برسالة SMS.
    if (!db.users[ph]) {
      db.users[ph] = { phone: ph, name: String(name || ph), createdAt: Date.now() };
      const token = crypto.randomBytes(24).toString('hex');
      db.tokens[token] = ph;
      db.users[ph].token = token;
    } else if (name) {
      db.users[ph].name = String(name);
    }
    save();
    return send(res, 200, { token: db.users[ph].token, user: { phone: ph, name: db.users[ph].name } });
  }

  const me = authUser(req);
  if (!me) return send(res, 401, { error: 'غير مسجل' });

  if (p.startsWith('/api/users/') && req.method === 'GET') {
    const ph = normPhone(decodeURIComponent(p.slice('/api/users/'.length)));
    const u = db.users[ph];
    if (!u) return send(res, 404, { error: 'المستخدم غير موجود على بلس شات بعد' });
    return send(res, 200, { user: { phone: u.phone, name: u.name } });
  }

  if (p === '/api/messages' && req.method === 'POST') {
    const { clientId, toPhone, body } = await readBody(req);
    const to = normPhone(toPhone);
    if (!clientId || !to || !body) return send(res, 400, { error: 'بيانات ناقصة' });
    if (!db.users[to]) return send(res, 404, { error: 'المستلم غير مسجل على بلس شات بعد' });
    // منع التكرار: نفس clientId من نفس المرسل = نفس الرسالة
    let msg = db.messages.find(m => m.from === me.phone && m.clientId === clientId);
    if (!msg) {
      msg = { id: crypto.randomBytes(8).toString('hex'), seq: ++db.seq, clientId,
        from: me.phone, to, body: String(body).slice(0, 4000), ts: Date.now(),
        deliveredAt: null, readAt: null };
      db.messages.push(msg);
      save();
    }
    return send(res, 200, { message: msg });
  }

  if (p === '/api/messages' && req.method === 'GET') {
    const since = parseInt(url.searchParams.get('since') || '0', 10) || 0;
    const list = db.messages.filter(m => m.seq > since && (m.to === me.phone || m.from === me.phone));
    let changed = false;
    for (const m of list) {
      if (m.to === me.phone && !m.deliveredAt) { m.deliveredAt = Date.now(); changed = true; }
    }
    if (changed) save();
    const users = {};
    for (const m of list) {
      for (const ph of [m.from, m.to]) {
        if (db.users[ph]) users[ph] = { phone: ph, name: db.users[ph].name };
      }
    }
    return send(res, 200, { messages: list, users, cursor: db.seq });
  }

  if (p === '/api/messages/read' && req.method === 'POST') {
    const { peerPhone } = await readBody(req);
    const peer = normPhone(peerPhone);
    let n = 0;
    for (const m of db.messages) {
      if (m.to === me.phone && m.from === peer && !m.readAt) { m.readAt = Date.now(); n++; }
    }
    if (n) save();
    return send(res, 200, { ok: true, read: n });
  }

  return send(res, 404, { error: 'غير موجود' });
});

server.listen(PORT, () => console.log('Plus Chat server listening on :' + PORT));
