// جداول Postgres منظمة + جدول media منفصل (v1.1.0) — طبقة dual-write
// وترحيل مختبرة، **مش مفعّلة افتراضيًا** (انظر README: تفعيلها على
// بيانات حية من غير قاعدة Postgres محلية للتحقق مخاطرة، فالتفعيل
// قرار صريح بمتغير بيئة بعد نسخة احتياطية).
//
// التصميم: حالة JSONB (pluschat_state) تفضل مصدر الحقيقة والـAPI زي
// ما هو. الجداول المنظمة نسخة مرآة: كل كيان صف، والوسائط base64
// بتتفك وتتخزن BYTEA في pluschat_media مخصومة بالهاش (dedup) وبره
// payload الكيان (بيفضل فيه mediaId بس). كده حجم الحالة وكل حفظ
// بيصغروا لما ييجي وقت القطع الكامل، من غير كسر أي عميل حالي.
const crypto = require('crypto');

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS pluschat_media (
     id TEXT PRIMARY KEY, sha256 TEXT NOT NULL UNIQUE, kind TEXT NOT NULL DEFAULT '',
     bytes INTEGER NOT NULL, data BYTEA NOT NULL,
     created_at TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `CREATE TABLE IF NOT EXISTS pluschat_users (
     phone TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '',
     photo_media TEXT REFERENCES pluschat_media(id),
     payload JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `CREATE TABLE IF NOT EXISTS pluschat_tokens (
     token_hash TEXT PRIMARY KEY, phone TEXT NOT NULL,
     payload JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `CREATE INDEX IF NOT EXISTS idx_pc_tokens_phone ON pluschat_tokens(phone)`,
  `CREATE TABLE IF NOT EXISTS pluschat_groups (
     id TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', admin TEXT NOT NULL DEFAULT '',
     photo_media TEXT REFERENCES pluschat_media(id),
     payload JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `CREATE TABLE IF NOT EXISTS pluschat_messages (
     id TEXT PRIMARY KEY, client_id TEXT NOT NULL DEFAULT '',
     sender TEXT NOT NULL DEFAULT '', recipient TEXT NOT NULL DEFAULT '',
     group_id TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT 'text',
     seq BIGINT NOT NULL DEFAULT 0, ts BIGINT NOT NULL DEFAULT 0,
     media_id TEXT REFERENCES pluschat_media(id),
     payload JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `CREATE INDEX IF NOT EXISTS idx_pc_msg_seq ON pluschat_messages(seq)`,
  `CREATE INDEX IF NOT EXISTS idx_pc_msg_peer ON pluschat_messages(sender, recipient, ts)`,
  `CREATE INDEX IF NOT EXISTS idx_pc_msg_group ON pluschat_messages(group_id, ts)`,
  `CREATE TABLE IF NOT EXISTS pluschat_channels (
     id TEXT PRIMARY KEY, owner TEXT NOT NULL DEFAULT '', name TEXT NOT NULL DEFAULT '',
     photo_media TEXT REFERENCES pluschat_media(id),
     payload JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `CREATE TABLE IF NOT EXISTS pluschat_channel_posts (
     id TEXT PRIMARY KEY, channel_id TEXT NOT NULL DEFAULT '',
     ts BIGINT NOT NULL DEFAULT 0,
     media_id TEXT REFERENCES pluschat_media(id),
     payload JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `CREATE TABLE IF NOT EXISTS pluschat_communities (
     id TEXT PRIMARY KEY, owner TEXT NOT NULL DEFAULT '', name TEXT NOT NULL DEFAULT '',
     payload JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `CREATE TABLE IF NOT EXISTS pluschat_statuses (
     id TEXT PRIMARY KEY, phone TEXT NOT NULL DEFAULT '', ts BIGINT NOT NULL DEFAULT 0,
     media_id TEXT REFERENCES pluschat_media(id),
     payload JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `CREATE TABLE IF NOT EXISTS pluschat_meta (
     key TEXT PRIMARY KEY, value JSONB NOT NULL,
     updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`,
];
const TABLES = ['pluschat_users', 'pluschat_tokens', 'pluschat_groups',
  'pluschat_messages', 'pluschat_channels', 'pluschat_channel_posts',
  'pluschat_communities', 'pluschat_statuses', 'pluschat_media', 'pluschat_meta'];

function sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }

/** يفك base64 بأمان؛ بيرجع null لو مش صالح/فاضي. */
function decodeMedia(b64) {
  if (!b64 || typeof b64 !== 'string' || b64.length < 8) return null;
  if (!/^[A-Za-z0-9+/=\s]+$/.test(b64)) return null;
  try {
    const buf = Buffer.from(b64, 'base64');
    return buf.length ? buf : null;
  } catch (e) { return null; }
}

/**
 * يحوّل حالة JSONB لصفوف منظمة + وسائط منفصلة (دالة نقية قابلة
 * للاختبار). payload كل كيان من غير media/photo base64، وفيه
 * mediaId/photoMediaId بدلها. الوسائط المكررة بتتخصم بالهاش.
 */
function entityRows(db) {
  const media = new Map(); // id -> {id, sha256, kind, bytes, data}
  const extract = (b64, kind) => {
    const buf = decodeMedia(b64);
    if (!buf) return null;
    const hash = sha256(buf);
    const id = 'm_' + hash.slice(0, 32);
    if (!media.has(id))
      media.set(id, { id, sha256: hash, kind: kind || '', bytes: buf.length, data: buf });
    return id;
  };
  const strip = (obj, mediaField, mediaId, idField) => {
    const copy = Object.assign({}, obj);
    if (mediaField) delete copy[mediaField];
    if (mediaId) copy[idField] = mediaId;
    return copy;
  };
  const users = Object.values(db.users || {}).map(u => {
    const mid = extract(u.photo, 'photo');
    return { phone: u.phone, name: u.name || '', photo_media: mid,
      payload: strip(u, 'photo', mid, 'photoMediaId') };
  }).filter(r => r.phone);
  const tokens = Object.entries(db.tokens || {}).map(([hash, e]) => ({
    token_hash: hash,
    phone: typeof e === 'string' ? e : (e && e.phone) || '',
    payload: typeof e === 'string' ? { phone: e } : (e || {}),
  }));
  const groups = Object.values(db.groups || {}).map(g => {
    const mid = extract(g.photo, 'photo');
    return { id: g.id, name: g.name || '', admin: g.admin || '',
      photo_media: mid, payload: strip(g, 'photo', mid, 'photoMediaId') };
  }).filter(r => r.id);
  const messages = (db.messages || []).map(m => {
    const mid = extract(m.media, m.kind || '');
    return { id: m.id, client_id: m.clientId || '', sender: m.from || '',
      recipient: m.to || '', group_id: m.groupId || '', kind: m.kind || 'text',
      seq: m.seq || 0, ts: m.ts || 0, media_id: mid,
      payload: strip(m, 'media', mid, 'mediaId') };
  }).filter(r => r.id);
  const channels = Object.values(db.channels || {}).map(ch => {
    const mid = extract(ch.photo, 'photo');
    return { id: ch.id, owner: ch.owner || '', name: ch.name || '',
      photo_media: mid, payload: strip(ch, 'photo', mid, 'photoMediaId') };
  }).filter(r => r.id);
  const channelPosts = (db.channelPosts || []).map(p => {
    const mid = extract(p.media, 'image');
    return { id: p.id, channel_id: p.channelId || '', ts: p.ts || 0,
      media_id: mid, payload: strip(p, 'media', mid, 'mediaId') };
  }).filter(r => r.id);
  const communities = Object.values(db.communities || {}).map(cm => ({
    id: cm.id, owner: cm.owner || '', name: cm.name || '', payload: cm,
  })).filter(r => r.id);
  const statuses = (db.statuses || []).map(s => {
    const mid = extract(s.media, s.kind || '');
    return { id: s.id, phone: s.phone || '', ts: s.ts || 0, media_id: mid,
      payload: strip(s, 'media', mid, 'mediaId') };
  }).filter(r => r.id);
  const meta = [
    { key: 'seq', value: db.seq || 0 },
    { key: 'tokenHashV', value: db.tokenHashV || 0 },
    { key: 'calls', value: db.calls || [] },
    { key: 'schema', value: { version: 1, dualWrite: true } },
  ];
  return { users, tokens, groups, messages, channels, channelPosts,
    communities, statuses, media: [...media.values()], meta };
}

function countsOf(rows) {
  return { users: rows.users.length, tokens: rows.tokens.length,
    groups: rows.groups.length, messages: rows.messages.length,
    channels: rows.channels.length, channelPosts: rows.channelPosts.length,
    communities: rows.communities.length, statuses: rows.statuses.length,
    media: rows.media.length };
}

const UPSERTS = {
  media: [`INSERT INTO pluschat_media (id, sha256, kind, bytes, data)
    VALUES ($1,$2,$3,$4,$5) ON CONFLICT (id) DO NOTHING`,
    r => [r.id, r.sha256, r.kind, r.bytes, r.data]],
  users: [`INSERT INTO pluschat_users (phone, name, photo_media, payload, updated_at)
    VALUES ($1,$2,$3,$4::jsonb, now())
    ON CONFLICT (phone) DO UPDATE SET name=EXCLUDED.name,
      photo_media=EXCLUDED.photo_media, payload=EXCLUDED.payload, updated_at=now()`,
    r => [r.phone, r.name, r.photo_media, JSON.stringify(r.payload)]],
  tokens: [`INSERT INTO pluschat_tokens (token_hash, phone, payload, updated_at)
    VALUES ($1,$2,$3::jsonb, now())
    ON CONFLICT (token_hash) DO UPDATE SET phone=EXCLUDED.phone,
      payload=EXCLUDED.payload, updated_at=now()`,
    r => [r.token_hash, r.phone, JSON.stringify(r.payload)]],
  groups: [`INSERT INTO pluschat_groups (id, name, admin, photo_media, payload, updated_at)
    VALUES ($1,$2,$3,$4,$5::jsonb, now())
    ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, admin=EXCLUDED.admin,
      photo_media=EXCLUDED.photo_media, payload=EXCLUDED.payload, updated_at=now()`,
    r => [r.id, r.name, r.admin, r.photo_media, JSON.stringify(r.payload)]],
  messages: [`INSERT INTO pluschat_messages
      (id, client_id, sender, recipient, group_id, kind, seq, ts, media_id, payload, updated_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb, now())
    ON CONFLICT (id) DO UPDATE SET seq=EXCLUDED.seq, media_id=EXCLUDED.media_id,
      payload=EXCLUDED.payload, updated_at=now()`,
    r => [r.id, r.client_id, r.sender, r.recipient, r.group_id, r.kind,
      r.seq, r.ts, r.media_id, JSON.stringify(r.payload)]],
  channels: [`INSERT INTO pluschat_channels (id, owner, name, photo_media, payload, updated_at)
    VALUES ($1,$2,$3,$4,$5::jsonb, now())
    ON CONFLICT (id) DO UPDATE SET owner=EXCLUDED.owner, name=EXCLUDED.name,
      photo_media=EXCLUDED.photo_media, payload=EXCLUDED.payload, updated_at=now()`,
    r => [r.id, r.owner, r.name, r.photo_media, JSON.stringify(r.payload)]],
  channelPosts: [`INSERT INTO pluschat_channel_posts
      (id, channel_id, ts, media_id, payload, updated_at)
    VALUES ($1,$2,$3,$4,$5::jsonb, now())
    ON CONFLICT (id) DO UPDATE SET media_id=EXCLUDED.media_id,
      payload=EXCLUDED.payload, updated_at=now()`,
    r => [r.id, r.channel_id, r.ts, r.media_id, JSON.stringify(r.payload)]],
  communities: [`INSERT INTO pluschat_communities (id, owner, name, payload, updated_at)
    VALUES ($1,$2,$3,$4::jsonb, now())
    ON CONFLICT (id) DO UPDATE SET owner=EXCLUDED.owner, name=EXCLUDED.name,
      payload=EXCLUDED.payload, updated_at=now()`,
    r => [r.id, r.owner, r.name, JSON.stringify(r.payload)]],
  statuses: [`INSERT INTO pluschat_statuses (id, phone, ts, media_id, payload, updated_at)
    VALUES ($1,$2,$3,$4,$5::jsonb, now())
    ON CONFLICT (id) DO UPDATE SET media_id=EXCLUDED.media_id,
      payload=EXCLUDED.payload, updated_at=now()`,
    r => [r.id, r.phone, r.ts, r.media_id, JSON.stringify(r.payload)]],
  meta: [`INSERT INTO pluschat_meta (key, value, updated_at)
    VALUES ($1,$2::jsonb, now())
    ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=now()`,
    r => [r.key, JSON.stringify(r.value)]],
};
const KEY_OF = {
  users: r => r.phone, tokens: r => r.token_hash, groups: r => r.id,
  messages: r => r.id, channels: r => r.id, channelPosts: r => r.id,
  communities: r => r.id, statuses: r => r.id, media: r => r.id,
  meta: r => r.key,
};
const TABLE_OF = { users: 'pluschat_users', tokens: 'pluschat_tokens',
  groups: 'pluschat_groups', messages: 'pluschat_messages',
  channels: 'pluschat_channels', channelPosts: 'pluschat_channel_posts',
  communities: 'pluschat_communities', statuses: 'pluschat_statuses',
  media: 'pluschat_media', meta: 'pluschat_meta' };
const PK_OF = { users: 'phone', tokens: 'token_hash', groups: 'id',
  messages: 'id', channels: 'id', channelPosts: 'id', communities: 'id',
  statuses: 'id', media: 'id', meta: 'key' };

/**
 * كاتب dual-write تزايدي: بيحتفظ بهاش آخر نسخة مكتوبة لكل كيان في
 * الذاكرة، فكل حفظ بيكتب المتغير بس (مش الحالة كلها). الحذف بيتم
 * للكيانات اللي اختفت — ما عدا media (يتامى بتتلم لاحقًا، حذفها
 * بدري ممكن يكسر مرجع لسه ما اتكتبش).
 */
function createDualWriter(opts) {
  const query = opts.query;
  const log = opts.log || console;
  let schemaReady = false;
  const written = new Map(); // table:key -> hash
  async function ensureSchema() {
    if (schemaReady) return;
    for (const sql of SCHEMA) await query(sql);
    schemaReady = true;
  }
  async function write(db) {
    await ensureSchema();
    const rows = entityRows(db);
    let upserts = 0, deletes = 0;
    // media الأول عشان مفاتيح الربط
    for (const name of ['media', 'users', 'tokens', 'groups', 'messages',
        'channels', 'channelPosts', 'communities', 'statuses', 'meta']) {
      const [sql, paramsOf] = UPSERTS[name];
      const seen = new Set();
      for (const row of rows[name]) {
        const key = name + ':' + KEY_OF[name](row);
        seen.add(key);
        const hash = sha256(Buffer.from(JSON.stringify(
          name === 'media' ? row.sha256 : row)));
        if (written.get(key) === hash) continue;
        await query(sql, paramsOf(row));
        written.set(key, hash);
        upserts++;
      }
      if (name !== 'media' && name !== 'meta') {
        for (const key of [...written.keys()]) {
          if (!key.startsWith(name + ':') || seen.has(key)) continue;
          await query('DELETE FROM ' + TABLE_OF[name]
            + ' WHERE ' + PK_OF[name] + ' = $1', [key.slice(name.length + 1)]);
          written.delete(key);
          deletes++;
        }
      }
    }
    return { upserts, deletes, counts: countsOf(rows) };
  }
  return { write, ensureSchema };
}

/**
 * ترحيل كامل آمن: نسخة احتياطية من صف الحالة الأول، بعدين schema
 * وتعبئة وتحقق أعداد — كله في transaction واحدة، وأي فشل rollback
 * فالحالة الأصلية ما بتتلمسش أصلًا. query لازم تكون على اتصال واحد
 * (client) عشان الـtransaction تبقى حقيقية.
 */
async function migrate(query, opts) {
  const stamp = (opts && opts.stamp)
    || new Date().toISOString().replace(/[^0-9]/g, '').slice(0, 14);
  const backupTable = 'pluschat_state_backup_' + stamp;
  await query('BEGIN');
  try {
    const cur = await query('SELECT data FROM pluschat_state WHERE id = 1');
    if (!cur.rows.length) throw new Error('مفيش صف حالة للترحيل');
    const db = cur.rows[0].data;
    await query('CREATE TABLE ' + backupTable
      + ' AS SELECT * FROM pluschat_state');
    for (const sql of SCHEMA) await query(sql);
    const writer = createDualWriter({ query, log: { log() {}, error() {} } });
    const res = await writer.write(db);
    // تحقق: أعداد الجداول = أعداد الحالة
    const expected = countsOf(entityRows(db));
    const tableFor = { users: 'pluschat_users', tokens: 'pluschat_tokens',
      groups: 'pluschat_groups', messages: 'pluschat_messages',
      channels: 'pluschat_channels', channelPosts: 'pluschat_channel_posts',
      communities: 'pluschat_communities', statuses: 'pluschat_statuses',
      media: 'pluschat_media' };
    for (const k of Object.keys(expected)) {
      const r = await query('SELECT COUNT(*)::int AS n FROM ' + tableFor[k]);
      const n = r.rows[0] && Number(r.rows[0].n);
      if (n !== expected[k])
        throw new Error('تحقق الأعداد فشل في ' + k + ': ' + n + ' != ' + expected[k]);
    }
    await query('COMMIT');
    return { backupTable, counts: expected, upserts: res.upserts };
  } catch (e) {
    try { await query('ROLLBACK'); } catch (e2) {}
    throw e;
  }
}

/** rollback: حذف الجداول المنظمة بس؛ حالة JSONB والنسخة الاحتياطية زي ما هما. */
async function rollback(query) {
  await query('BEGIN');
  try {
    for (const t of TABLES) await query('DROP TABLE IF EXISTS ' + t + ' CASCADE');
    await query('COMMIT');
  } catch (e) {
    try { await query('ROLLBACK'); } catch (e2) {}
    throw e;
  }
}

module.exports = { SCHEMA, TABLES, entityRows, countsOf, createDualWriter,
  migrate, rollback, decodeMedia };
