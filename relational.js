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
  // الحذف بس لو الوسيط اتفصل فعلًا؛ القيمة الفاضية/غير الصالحة
  // بتفضل inline زي ما هي عشان المرآة ما تضيّعش أي بيانات.
  const strip = (obj, mediaField, mediaId, idField) => {
    const copy = Object.assign({}, obj);
    if (mediaId) {
      delete copy[mediaField]; delete copy[mediaField + 'Ref'];
      copy[idField] = mediaId;
    }
    return copy;
  };
  const stripMany = (obj, specs) => {
    let copy = Object.assign({}, obj);
    for (const [field, kind] of specs) {
      const mid = extract(copy[field], kind);
      if (mid) { delete copy[field]; copy[field + 'Ref'] = mid; }
    }
    return copy;
  };
  const users = Object.values(db.users || {}).map(u => {
    const mid = extract(u.photo, 'photo') || u.photoRef || null;
    let payload = strip(u, 'photo', mid, 'photoMediaId');
    if (u.stickerLib && Array.isArray(u.stickerLib.items)) {
      payload = Object.assign({}, payload, { stickerLib: Object.assign(
        {}, u.stickerLib, { items: u.stickerLib.items.map(it =>
          (it && typeof it === 'object') ? stripMany(it, [['media', 'sticker']]) : it) }) });
    }
    return { phone: u.phone, name: u.name || '', photo_media: mid, payload };
  }).filter(r => r.phone);
  const tokens = Object.entries(db.tokens || {}).map(([hash, e]) => ({
    token_hash: hash,
    phone: typeof e === 'string' ? e : (e && e.phone) || '',
    payload: e === undefined ? {} : e,
  }));
  const groups = Object.values(db.groups || {}).map(g => {
    const mid = extract(g.photo, 'photo') || g.photoRef || null;
    return { id: g.id, name: g.name || '', admin: g.admin || '',
      photo_media: mid, payload: strip(g, 'photo', mid, 'photoMediaId') };
  }).filter(r => r.id);
  const messages = (db.messages || []).map(m => {
    const mid = extract(m.media, m.kind || '') || m.mediaRef || null;
    return { id: m.id, client_id: m.clientId || '', sender: m.from || '',
      recipient: m.to || '', group_id: m.groupId || '', kind: m.kind || 'text',
      seq: m.seq || 0, ts: m.ts || 0, media_id: mid,
      payload: stripMany(strip(m, 'media', mid, 'mediaId'), [['thumb', 'thumb']]) };
  }).filter(r => r.id);
  const channels = Object.values(db.channels || {}).map(ch => {
    const mid = extract(ch.photo, 'photo') || ch.photoRef || null;
    return { id: ch.id, owner: ch.owner || '', name: ch.name || '',
      photo_media: mid, payload: strip(ch, 'photo', mid, 'photoMediaId') };
  }).filter(r => r.id);
  const channelPosts = (db.channelPosts || []).map(p => {
    const mid = extract(p.media, 'image') || p.mediaRef || null;
    return { id: p.id, channel_id: p.channelId || '', ts: p.ts || 0,
      media_id: mid, payload: strip(p, 'media', mid, 'mediaId') };
  }).filter(r => r.id);
  const communities = Object.values(db.communities || {}).map(cm => {
    const mid = extract(cm.photo, 'photo') || cm.photoRef || null;
    return { id: cm.id, owner: cm.owner || '', name: cm.name || '',
      payload: strip(cm, 'photo', mid, 'photoMediaId') };
  }).filter(r => r.id);
  const statuses = (db.statuses || []).map(s => {
    const mid = extract(s.media, s.kind || '') || s.mediaRef || null;
    return { id: s.id, phone: s.phone || '', ts: s.ts || 0, media_id: mid,
      payload: stripMany(strip(s, 'media', mid, 'mediaId'),
        [['audio', 'audio'], ['thumb', 'thumb']]) };
  }).filter(r => r.id);
  const KNOWN = new Set(['users', 'tokens', 'groups', 'messages', 'channels',
    'channelPosts', 'communities', 'statuses', 'seq', 'tokenHashV', 'calls',
    'reports', 'settings', 'passwordResets', 'e2eeDirectory', 'mediaObjects']);
  // meta للمفاتيح الموجودة فعلًا بس، عشان إعادة البناء تبقى مطابقة
  // للأصل من غير مفاتيح افتراضية مضافة.
  const meta = [{ key: 'schema', value: { version: 2, dualWrite: true } }];
  for (const k of ['seq', 'tokenHashV', 'calls', 'reports', 'settings',
      'passwordResets', 'e2eeDirectory', 'mediaObjects'])
    if (k in db) meta.push({ key: k, value: db[k] });
  // أي مفتاح علوي جديد في المستقبل بيتحفظ في meta بدل ما يضيع
  for (const k of Object.keys(db))
    if (!KNOWN.has(k)) meta.push({ key: 'extra:' + k, value: db[k] });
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
  let reconciled = false;
  const written = new Map(); // table:key -> hash
  async function ensureSchema() {
    if (schemaReady) return;
    for (const sql of SCHEMA) await query(sql);
    schemaReady = true;
  }
  async function write(db) {
    await ensureSchema();
    const rows = entityRows(db);
    // أول كتابة بعد إعادة تشغيل: written فاضية، فالكيانات اللي اتحذفت
    // والسيرفر مقفول عمرها ما هتتمسح من المرآة. بنجيب مفاتيح الجداول
    // الحالية مرة واحدة ونعتبر اللي مش في الحالة مرشح حذف.
    const stale = {};
    if (!reconciled) {
      reconciled = true;
      for (const name of Object.keys(TABLE_OF)) {
        if (name === 'media' || name === 'meta') continue;
        try {
          const r = await query('SELECT ' + PK_OF[name] + ' AS pk FROM '
            + TABLE_OF[name]);
          stale[name] = (r.rows || []).map(x => String(x.pk));
        } catch (e) { stale[name] = []; }
      }
    }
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
        for (const pk of (stale[name] || [])) {
          if (seen.has(name + ':' + pk)) continue;
          await query('DELETE FROM ' + TABLE_OF[name]
            + ' WHERE ' + PK_OF[name] + ' = $1', [pk]);
          deletes++;
        }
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
    // حالة مفصولة الوسائط: رجّعها الأول عشان المرآة والتحقق يشوفوا
    // البيانات كاملة، وإلا الترحيل يقف بدل ما يبني مرآة ناقصة.
    const refs = collectMediaRefs(db);
    if (refs.length) {
      const mr = await query(
        'SELECT id, data FROM pluschat_media WHERE id = ANY($1)', [refs]);
      const byId = new Map((mr.rows || []).map(r => [r.id,
        (Buffer.isBuffer(r.data) ? r.data : Buffer.from(r.data || ''))
          .toString('base64')]));
      const res2 = rehydrateState(db, byId);
      if (res2.missing)
        throw new Error('مراجع وسائط مفقودة في القاعدة: ' + res2.missing);
    }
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
    // تحقق أقوى من الأعداد: إعادة بناء الحالة من الصفوف المنظمة
    // ومقارنتها بالأصلية. أي فرق = rollback، مفيش ترحيل ناقص بيعدي.
    const rebuilt = reconstruct(entityRows(db));
    if (canonical(rebuilt) !== canonical(db))
      throw new Error('تحقق إعادة البناء فشل: الحالة المعاد بناؤها مختلفة عن الأصلية');
    await query('COMMIT');
    return { backupTable, counts: expected, upserts: res.upserts,
      roundTrip: true };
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


// ===== فصل الوسائط من صف الحالة نفسه (v1.5.14) =====
// المشكلة: كل حفظ بيسلسل الحالة كلها بما فيها base64 الصور والفيديو
// ويعمل UPSERT لصف JSONB واحد ضخم. الحل الآمن القابل للرجوع:
// عند الحفظ (بعلم PLUSCHAT_MEDIA_SEPARATION=1) الوسائط الصالحة بتتفصل
// لجدول pluschat_media (BYTEA، مخصومة بالهاش) وصف الحالة بيحتفظ
// بمرجع <field>Ref بس، فحجم الصف وكلفة كل حفظ بيصغروا جدًا.
// عند التحميل المراجع بتترجع base64 في الذاكرة مهما كان العلم،
// فالـAPI والعميل ما بيتغيروش. إطفاء العلم + إعادة تشغيل = الحفظ
// اللي بعده بيرجع inline كامل (rollback من غير فقد).
// قواعد أمان: ما بنفصلش غير base64 قانوني (canonical) طويل كفاية،
// وأي قيمة تانية (data: URL، تالفة، قصيرة) بتفضل inline زي ما هي.
// الفصل ما بيعدّلش كائن الحالة الحي أبدًا (نسخ سطحية للكيانات).
const MEDIA_MIN_CHARS = 128;
const MEDIA_COLLECTIONS = [
  ['users', 'map', ['photo']],
  ['groups', 'map', ['photo']],
  ['channels', 'map', ['photo']],
  ['communities', 'map', ['photo']],
  ['messages', 'list', ['media', 'thumb']],
  ['channelPosts', 'list', ['media']],
  ['statuses', 'list', ['media', 'audio', 'thumb']],
];
// كاش قيمة base64 -> id عشان الحفظ المتكرر ما يفكش نفس الوسيط كل مرة.
// المفتاح هو النص نفسه (V8 بيخزن هاشه) والسقف بيمنع نمو بلا حد.
const mediaIdCache = new Map();
function canonicalMediaId(value) {
  if (typeof value !== 'string' || value.length < MEDIA_MIN_CHARS) return null;
  const hit = mediaIdCache.get(value);
  if (hit) return hit; // {id, sha256, bytes} من غير البيانات نفسها
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return null;
  let buf;
  try { buf = Buffer.from(value, 'base64'); } catch (e) { return null; }
  if (!buf.length || buf.toString('base64') !== value) return null;
  const hash = sha256(buf);
  const id = 'm_' + hash.slice(0, 32);
  const info = { id, sha256: hash, bytes: buf.length };
  if (mediaIdCache.size > 5000) mediaIdCache.clear();
  mediaIdCache.set(value, info);
  return info;
}

/**
 * يفصل وسائط الحالة: بيرجع { state, media } حيث state نسخة من غير
 * base64 الوسائط المفصولة (فيها <field>Ref) وmedia صفوف جاهزة
 * للإدخال في pluschat_media. الحالة الأصلية ما بتتلمسش.
 */
function separateState(db, opts) {
  const knownIds = (opts && opts.knownIds) || null;
  const media = new Map();
  const state = Object.assign({}, db);
  const separateEntity = (entity, fields) => {
    let copy = null;
    for (const field of fields) {
      const refField = field + 'Ref';
      if (entity[refField] && !entity[field]) continue; // مرجع سابق محفوظ
      const info = canonicalMediaId(entity[field]);
      if (!info) continue;
      const id = info.id;
      // فك البيانات بس لوسيط لسه مش معروف إنه مكتوب في القاعدة،
      // عشان الحفظ المتكرر ما يفكش كل الوسائط كل مرة.
      if (!media.has(id) && !(knownIds && knownIds.has(id)))
        media.set(id, { id, sha256: info.sha256, kind: field,
          bytes: info.bytes, data: Buffer.from(entity[field], 'base64') });
      if (!copy) copy = Object.assign({}, entity);
      copy[field] = '';
      copy[refField] = id;
    }
    return copy || entity;
  };
  for (const [coll, type, fields] of MEDIA_COLLECTIONS) {
    const src = db[coll];
    if (!src || typeof src !== 'object') continue;
    if (type === 'list') {
      if (!Array.isArray(src)) continue;
      state[coll] = src.map(e =>
        (e && typeof e === 'object') ? separateEntity(e, fields) : e);
    } else {
      const out = {};
      for (const [k, e] of Object.entries(src)) {
        let v = (e && typeof e === 'object') ? separateEntity(e, fields) : e;
        if (coll === 'users' && e && e.stickerLib
            && Array.isArray(e.stickerLib.items)) {
          const items = e.stickerLib.items.map(it =>
            (it && typeof it === 'object')
              ? separateEntity(it, ['media']) : it);
          if (items.some((it, i) => it !== e.stickerLib.items[i])) {
            v = Object.assign({}, v, { stickerLib: Object.assign(
              {}, e.stickerLib, { items }) });
          }
        }
        out[k] = v;
      }
      state[coll] = out;
    }
  }
  return { state, media: [...media.values()] };
}

/** كل مراجع الوسائط في حالة مفصولة (لجلبها عند التحميل). */
function collectMediaRefs(db) {
  const ids = new Set();
  const scan = (e, fields) => {
    if (!e || typeof e !== 'object') return;
    for (const f of fields) {
      const ref = e[f + 'Ref'];
      if (typeof ref === 'string' && ref && !e[f]) ids.add(ref);
    }
  };
  for (const [coll, type, fields] of MEDIA_COLLECTIONS) {
    const src = db[coll];
    if (!src || typeof src !== 'object') continue;
    const entities = type === 'list'
      ? (Array.isArray(src) ? src : []) : Object.values(src);
    for (const e of entities) {
      scan(e, fields);
      if (coll === 'users' && e && e.stickerLib
          && Array.isArray(e.stickerLib.items))
        for (const it of e.stickerLib.items) scan(it, ['media']);
    }
  }
  return [...ids];
}

/**
 * يرجع الوسائط لمكانها: mediaById خريطة id -> base64. المرجع اللي
 * مش موجود في الخريطة بيضل زي ما هو (ما بيضيعش) وبيتعد في missing.
 */
function rehydrateState(db, mediaById) {
  let restored = 0, missing = 0;
  const fix = (e, fields) => {
    if (!e || typeof e !== 'object') return;
    for (const f of fields) {
      const ref = e[f + 'Ref'];
      if (typeof ref !== 'string' || !ref || e[f]) continue;
      const b64 = mediaById.get(ref);
      if (typeof b64 === 'string') {
        e[f] = b64; delete e[f + 'Ref']; restored++;
      } else missing++;
    }
  };
  for (const [coll, type, fields] of MEDIA_COLLECTIONS) {
    const src = db[coll];
    if (!src || typeof src !== 'object') continue;
    const entities = type === 'list'
      ? (Array.isArray(src) ? src : []) : Object.values(src);
    for (const e of entities) {
      fix(e, fields);
      if (coll === 'users' && e && e.stickerLib
          && Array.isArray(e.stickerLib.items))
        for (const it of e.stickerLib.items) fix(it, ['media']);
    }
  }
  return { restored, missing };
}

/** JSON قانوني بمفاتيح مرتبة — لمقارنة الحالات بعمق. */
function canonical(value) {
  if (value === null || typeof value !== 'object')
    return JSON.stringify(value === undefined ? null : value);
  if (Array.isArray(value))
    return '[' + value.map(canonical).join(',') + ']';
  return '{' + Object.keys(value).sort()
    .map(k => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}';
}

/**
 * إعادة بناء الحالة من صفوف entityRows — إثبات إن الفصل بلا فقد.
 * الوسائط بترجع base64 من صفوف media، وmeta بترجع مفاتيحها العلوية.
 */
function reconstruct(rows) {
  const mediaById = new Map(rows.media.map(m =>
    [m.id, m.data.toString('base64')]));
  const restore = (payload, specs) => {
    const out = Object.assign({}, payload);
    for (const [field, refField] of specs) {
      const ref = out[refField];
      if (ref && mediaById.has(ref)) {
        out[field] = mediaById.get(ref); delete out[refField];
      }
    }
    return out;
  };
  const db = {};
  db.users = {};
  for (const r of rows.users) {
    let u = restore(r.payload, [['photo', 'photoMediaId']]);
    if (u.stickerLib && Array.isArray(u.stickerLib.items))
      u = Object.assign({}, u, { stickerLib: Object.assign({}, u.stickerLib,
        { items: u.stickerLib.items.map(it =>
          restore(it, [['media', 'mediaRef']])) }) });
    db.users[r.phone] = u;
  }
  db.tokens = {};
  for (const r of rows.tokens) db.tokens[r.token_hash] = r.payload;
  db.groups = {};
  for (const r of rows.groups)
    db.groups[r.id] = restore(r.payload, [['photo', 'photoMediaId']]);
  db.messages = rows.messages.map(r => restore(r.payload,
    [['media', 'mediaId'], ['thumb', 'thumbRef']]));
  db.channels = {};
  for (const r of rows.channels)
    db.channels[r.id] = restore(r.payload, [['photo', 'photoMediaId']]);
  db.channelPosts = rows.channelPosts.map(r =>
    restore(r.payload, [['media', 'mediaId']]));
  db.communities = {};
  for (const r of rows.communities)
    db.communities[r.id] = restore(r.payload, [['photo', 'photoMediaId']]);
  db.statuses = rows.statuses.map(r => restore(r.payload,
    [['media', 'mediaId'], ['audio', 'audioRef'], ['thumb', 'thumbRef']]));
  for (const m of rows.meta) {
    if (m.key === 'schema') continue;
    if (m.key.startsWith('extra:')) db[m.key.slice(6)] = m.value;
    else db[m.key] = m.value;
  }
  return db;
}

module.exports = { SCHEMA, TABLES, entityRows, countsOf, createDualWriter,
  migrate, rollback, decodeMedia, separateState, collectMediaRefs,
  rehydrateState, reconstruct, canonical, MEDIA_MIN_CHARS };
