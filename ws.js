// WebSocket خام RFC6455 محدود وآمن (v1.1.0) — من غير أي مكتبة.
// الغرض الوحيد: إشعار مزامنة خفيف {type:"sync",reason} للمستخدم
// المقصود، فالتطبيق يشغّل Sync العادية (HTTP) فورًا بدل الاستطلاع.
// مفيش محتوى رسائل ولا بيانات مستخدمين على القناة دي أبدًا.
//
// الأمان:
// - التوكن ما بيتبعتش في URL (بيتسجل في لوجات البروكسي)؛ المصادقة
//   أول رسالة نصية بعد الاتصال {type:"auth",token} خلال مهلة قصيرة.
// - إطارات العميل لازم تكون masked (RFC6455 §5.1) وإلا إغلاق 1002.
// - حد حجم إطار/رسالة مجمعة 16KB (التوكن بس)، وحد عدد رسائل،
//   وحد اتصالات لكل مستخدم وإجمالي، وping/pong دوري وإغلاق نظيف.
const crypto = require('crypto');

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_PAYLOAD = 16384;
const AUTH_TIMEOUT_MS = 5000;
const PING_MS = 30000;
const MAX_PER_USER = 5;
const MAX_TOTAL = 2000;
const MAX_MSGS_PER_MIN = 30;

function acceptKey(key) {
  return crypto.createHash('sha1').update(String(key) + GUID).digest('base64');
}

// إطار سيرفر (غير masked). payload Buffer أو string.
function encodeFrame(opcode, payload) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload || ''));
  const len = data.length;
  let head;
  if (len < 126) { head = Buffer.alloc(2); head[1] = len; }
  else if (len < 65536) { head = Buffer.alloc(4); head[1] = 126; head.writeUInt16BE(len, 2); }
  else { head = Buffer.alloc(10); head[1] = 127; head.writeBigUInt64BE(BigInt(len), 2); }
  head[0] = 0x80 | (opcode & 0x0f);
  return Buffer.concat([head, data]);
}

// محلل إطارات تزايدي: بيستقبل chunks وبيطلع إطارات كاملة، ويرمي
// خطأ بكود إغلاق عند أي مخالفة بروتوكول/حجم.
class FrameParser {
  constructor(maxPayload) { this.buf = Buffer.alloc(0); this.max = maxPayload || MAX_PAYLOAD; }
  push(chunk) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    const frames = [];
    for (;;) {
      if (this.buf.length < 2) break;
      const b0 = this.buf[0], b1 = this.buf[1];
      const fin = (b0 & 0x80) !== 0;
      const rsv = b0 & 0x70;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f, off = 2;
      if (rsv) throw wsError(1002, 'rsv');
      if (!masked) throw wsError(1002, 'unmasked client frame');
      if (opcode >= 8 && (!fin || len > 125)) throw wsError(1002, 'bad control frame');
      if (![0, 1, 2, 8, 9, 10].includes(opcode)) throw wsError(1002, 'bad opcode');
      if (len === 126) {
        if (this.buf.length < off + 2) break;
        len = this.buf.readUInt16BE(off); off += 2;
      } else if (len === 127) {
        if (this.buf.length < off + 8) break;
        const big = this.buf.readBigUInt64BE(off); off += 8;
        if (big > BigInt(this.max)) throw wsError(1009, 'frame too big');
        len = Number(big);
      }
      if (len > this.max) throw wsError(1009, 'frame too big');
      if (this.buf.length < off + 4 + len) break;
      const mask = this.buf.subarray(off, off + 4); off += 4;
      const payload = Buffer.alloc(len);
      for (let i = 0; i < len; i++) payload[i] = this.buf[off + i] ^ mask[i & 3];
      this.buf = this.buf.subarray(off + len);
      frames.push({ fin, opcode, payload });
    }
    return frames;
  }
}
function wsError(code, msg) { const e = new Error(msg); e.closeCode = code; return e; }

/**
 * createWsHub({ authenticate(token)->phone|null, log, pingMs, authTimeoutMs })
 * بيرجع { handleUpgrade(req,socket,head), notify(phones,reason), closeAll, stats }
 */
function createWsHub(opts) {
  const authenticate = opts.authenticate;
  const log = opts.log || (() => {});
  const pingMs = opts.pingMs || PING_MS;
  const authTimeoutMs = opts.authTimeoutMs || AUTH_TIMEOUT_MS;
  const byPhone = new Map(); // phone -> Set<conn>
  let total = 0;

  function send(conn, opcode, payload) {
    if (conn.closed) return false;
    try { conn.socket.write(encodeFrame(opcode, payload)); return true; }
    catch (e) { closeConn(conn, 1011); return false; }
  }
  function closeConn(conn, code) {
    if (conn.closed) return;
    conn.closed = true;
    clearTimeout(conn.authTimer); clearInterval(conn.pingTimer);
    if (conn.phone && byPhone.has(conn.phone)) {
      byPhone.get(conn.phone).delete(conn);
      if (!byPhone.get(conn.phone).size) byPhone.delete(conn.phone);
    }
    total = Math.max(0, total - 1);
    try {
      const p = Buffer.alloc(2); p.writeUInt16BE(code || 1000, 0);
      conn.socket.write(encodeFrame(8, p));
    } catch (e) {}
    try { conn.socket.end(); } catch (e) {}
    // لو الطرف التاني ما قفلش، اقطع بعد ثانية
    const t = setTimeout(() => { try { conn.socket.destroy(); } catch (e) {} }, 1000);
    if (t.unref) t.unref();
  }

  function handleUpgrade(req, socket, head) {
    const reject = (code) => {
      try { socket.write('HTTP/1.1 ' + code + ' X\r\nConnection: close\r\n\r\n'); } catch (e) {}
      try { socket.destroy(); } catch (e) {}
    };
    let pathname = '';
    try { pathname = new URL(req.url, 'http://x').pathname; } catch (e) {}
    const key = req.headers['sec-websocket-key'];
    const upgrade = String(req.headers['upgrade'] || '').toLowerCase();
    const version = String(req.headers['sec-websocket-version'] || '');
    if (pathname !== '/ws' || upgrade !== 'websocket' || !key || version !== '13')
      return reject(400);
    if (total >= MAX_TOTAL) return reject(503);
    socket.write('HTTP/1.1 101 Switching Protocols\r\n'
      + 'Upgrade: websocket\r\nConnection: Upgrade\r\n'
      + 'Sec-WebSocket-Accept: ' + acceptKey(key) + '\r\n\r\n');
    socket.setNoDelay(true);
    total++;
    const conn = { socket, phone: null, closed: false, parser: new FrameParser(),
      fragOp: -1, fragParts: [], fragSize: 0, awaitingPong: false,
      msgCount: 0, msgWindowAt: Date.now() };
    conn.authTimer = setTimeout(() => closeConn(conn, 4001), authTimeoutMs);
    if (conn.authTimer.unref) conn.authTimer.unref();
    conn.pingTimer = setInterval(() => {
      if (conn.closed) return;
      if (conn.awaitingPong) return closeConn(conn, 1001); // ميت
      conn.awaitingPong = true;
      send(conn, 9, 'pc');
    }, pingMs);
    if (conn.pingTimer.unref) conn.pingTimer.unref();

    const onData = (chunk) => {
      let frames;
      try { frames = conn.parser.push(chunk); }
      catch (e) { return closeConn(conn, e.closeCode || 1002); }
      for (const f of frames) {
        if (conn.closed) return;
        if (f.opcode === 9) { send(conn, 10, f.payload); continue; }
        if (f.opcode === 10) { conn.awaitingPong = false; continue; }
        if (f.opcode === 8) return closeConn(conn, 1000);
        // رسائل بيانات (نص/ثنائي/تكملة) مع تجميع fragmentation محدود
        if (f.opcode !== 0) {
          if (conn.fragOp !== -1) return closeConn(conn, 1002);
          conn.fragOp = f.opcode; conn.fragParts = [f.payload];
          conn.fragSize = f.payload.length;
        } else {
          if (conn.fragOp === -1) return closeConn(conn, 1002);
          conn.fragParts.push(f.payload); conn.fragSize += f.payload.length;
        }
        if (conn.fragSize > MAX_PAYLOAD) return closeConn(conn, 1009);
        if (!f.fin) continue;
        const op = conn.fragOp;
        const data = Buffer.concat(conn.fragParts);
        conn.fragOp = -1; conn.fragParts = []; conn.fragSize = 0;
        onMessage(conn, op, data);
      }
    };
    socket.on('data', onData);
    socket.on('error', () => closeConn(conn, 1011));
    socket.on('close', () => closeConn(conn, 1006));
    if (head && head.length) onData(head);
  }

  function onMessage(conn, opcode, data) {
    const now = Date.now();
    if (now - conn.msgWindowAt > 60000) { conn.msgWindowAt = now; conn.msgCount = 0; }
    if (++conn.msgCount > MAX_MSGS_PER_MIN) return closeConn(conn, 1008);
    if (opcode !== 1) return closeConn(conn, 1003); // نص JSON بس
    let obj = null;
    try { obj = JSON.parse(data.toString('utf8')); } catch (e) {}
    if (!conn.phone) {
      // أول رسالة لازم مصادقة بتوكن (مش في URL)
      if (!obj || obj.type !== 'auth' || typeof obj.token !== 'string'
          || obj.token.length < 16 || obj.token.length > 512)
        return closeConn(conn, 4001);
      let phone = null;
      try { phone = authenticate(obj.token); } catch (e) { phone = null; }
      if (!phone) return closeConn(conn, 4001);
      const set = byPhone.get(phone) || new Set();
      if (set.size >= MAX_PER_USER) return closeConn(conn, 4002);
      conn.phone = phone; set.add(conn); byPhone.set(phone, set);
      clearTimeout(conn.authTimer);
      send(conn, 1, JSON.stringify({ type: 'ready' }));
      log('ws_auth_ok');
      return;
    }
    // بعد المصادقة: العميل ما يبعتش غير نبضة تطبيق اختيارية؛ الباقي تجاهل
    if (obj && obj.type === 'ping') send(conn, 1, JSON.stringify({ type: 'pong' }));
  }

  /** إشعار مزامنة للمقصودين بس — من غير أي محتوى. بيرجع عدد الاتصالات. */
  function notify(phones, reason) {
    const safeReason = /^[a-z-]{1,24}$/.test(String(reason || '')) ? reason : 'sync';
    const payload = JSON.stringify({ type: 'sync', reason: safeReason });
    let sent = 0;
    for (const ph of new Set(phones || [])) {
      const set = byPhone.get(ph);
      if (!set) continue;
      for (const conn of [...set]) if (send(conn, 1, payload)) sent++;
    }
    return sent;
  }

  function closeAll() {
    for (const set of [...byPhone.values()]) for (const c of [...set]) closeConn(c, 1001);
  }
  function stats() { return { users: byPhone.size, connections: total }; }

  return { handleUpgrade, notify, closeAll, stats };
}

module.exports = { createWsHub, encodeFrame, FrameParser, acceptKey, MAX_PAYLOAD };
