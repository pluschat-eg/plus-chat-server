// طبقة تخزين بلس شات: PostgreSQL لو DATABASE_URL موجودة، وملف JSON لو مش موجودة.
// التصميم: جدول واحد pluschat_state بصف واحد JSONB فيه حالة السيرفر كلها،
// عشان سلوك الـAPI يفضل زي ما هو بالظبط والترحيل من JSON يبقى آمن ومرة واحدة.
// v1.1.0: مرآة جداول منظمة + جدول media منفصل (relational.js) كـ
// dual-write اختياري بمتغير PLUSCHAT_RELATIONAL_DUAL_WRITE=1 —
// مقفول افتراضيًا عمدًا: الحالة JSONB مصدر الحقيقة، وتفعيل المرآة
// على بيانات حية قرار صريح بعد نسخة احتياطية (migrate-relational.js).
const fs = require('fs');
const { createDualWriter } = require('./relational');

const CREATE_TABLE = `CREATE TABLE IF NOT EXISTS pluschat_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  data JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
)`;
const SELECT_STATE = 'SELECT data FROM pluschat_state WHERE id = 1';
const UPSERT_STATE = `INSERT INTO pluschat_state (id, data, updated_at)
  VALUES (1, $1::jsonb, now())
  ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`;

function defaultPoolFactory(databaseUrl) {
  // require كسول: من غير DATABASE_URL السيرفر بيشتغل من غير مكتبة pg أصلًا
  const { Pool } = require('pg');
  const needsSsl = /sslmode=(require|verify-ca|verify-full)/i.test(databaseUrl)
    || /neon\.tech|supabase\.co|pooler\.supabase\.com/i.test(databaseUrl);
  return new Pool({
    connectionString: databaseUrl,
    max: 3, // اتصالات قليلة تكفي سيرفر واحد؛ رابط Neon الـpooled بيتحمل أكتر
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 15000, // Neon بيصحى من النوم في ثواني
    ssl: needsSsl ? { rejectUnauthorized: true } : undefined,
  });
}

function createStorage(opts) {
  const databaseUrl = opts.databaseUrl || '';
  const dataFile = opts.dataFile;
  const log = opts.log || console;
  const poolFactory = opts.poolFactory || defaultPoolFactory;
  const retryMs = opts.retryMs === undefined ? 5000 : opts.retryMs;
  const mode = databaseUrl ? 'postgres' : 'json';
  let pool = null;
  const dualWrite = mode === 'postgres' && opts.dualWrite === true;
  let dualWriter = null;
  let saveTimer = null;
  let writeChain = Promise.resolve();
  let pendingSnapshot = null;
  // آخر getDb مستني المؤقّت: flush() لازم يكتبه فورًا مش يلغي المؤقّت
  // ويرمي الحفظ (ده كان بيضيّع آخر تغيير عند SIGTERM).
  let pendingGetDb = null;

  function loadJsonFile() {
    const empty = { users: {}, tokens: {}, messages: [], groups: {}, statuses: [],
      seq: 0, channels: {}, channelPosts: [], communities: {} };
    const parse = (file) => {
      const loaded = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!loaded || typeof loaded !== 'object' || Array.isArray(loaded))
        throw new Error('ملف البيانات مش كائن JSON صالح');
      return loaded;
    };
    try {
      return { data: Object.assign(empty, parse(dataFile)), existed: true };
    } catch (e) {
      if (e.code !== 'ENOENT') {
        log.error('تحذير: ملف البيانات الأساسي تالف، بنحاول النسخة الاحتياطية:', e.message);
        try {
          const data = Object.assign(empty, parse(dataFile + '.bak'));
          log.error('تم استرجاع البيانات من النسخة الاحتياطية .bak');
          return { data, existed: true };
        } catch (e2) {
          if (e2.code !== 'ENOENT')
            log.error('تحذير: النسخة الاحتياطية كمان تالفة، بنبدأ ببيانات فاضية:', e2.message);
        }
      }
    }
    return { data: empty, existed: false };
  }

  // بترجع { data, migrated } — في وضع Postgres: لو الجدول فيه بيانات تستخدمها،
  // ولو فاضي ترحّل بيانات ملف JSON الحالي مرة واحدة وتحفظها.
  async function load() {
    const file = loadJsonFile();
    if (mode === 'json') return { data: file.data, migrated: false };
    pool = poolFactory(databaseUrl);
    pool.on('error', (e) => log.error('خطأ في اتصال قاعدة البيانات:', e.message));
    await pool.query(CREATE_TABLE);
    const r = await pool.query(SELECT_STATE);
    if (r.rows.length && r.rows[0].data && typeof r.rows[0].data === 'object') {
      log.log('التخزين: PostgreSQL (بيانات موجودة، مفيش ترحيل)');
      return { data: r.rows[0].data, migrated: false };
    }
    await pool.query(UPSERT_STATE, [JSON.stringify(file.data)]);
    log.log(file.existed
      ? 'التخزين: PostgreSQL — تم ترحيل بيانات JSON الحالية لقاعدة البيانات'
      : 'التخزين: PostgreSQL — قاعدة بيانات جديدة فاضية');
    return { data: file.data, migrated: file.existed };
  }

  function writeJsonNow(snapshot) {
    const tmp = dataFile + '.tmp';
    fs.writeFileSync(tmp, snapshot);
    try { if (fs.existsSync(dataFile)) fs.copyFileSync(dataFile, dataFile + '.bak'); }
    catch (e) { log.error('تحذير: فشل حفظ النسخة الاحتياطية .bak:', e.message); }
    fs.renameSync(tmp, dataFile);
  }

  function pumpWrites() {
    writeChain = writeChain.then(async () => {
      while (pendingSnapshot !== null) {
        const snapshot = pendingSnapshot;
        pendingSnapshot = null;
        try {
          if (mode === 'postgres') {
            await pool.query(UPSERT_STATE, [snapshot]);
            if (dualWrite) {
              // المرآة المنظمة ما توقعش الحفظ الأساسي أبدًا: فشلها
              // بيتسجل وبيتعاد في الحفظ اللي بعده (الهاشات ما اتعلمتش)
              try {
                if (!dualWriter)
                  dualWriter = createDualWriter({
                    query: (sql, params) => pool.query(sql, params), log });
                await dualWriter.write(JSON.parse(snapshot));
              } catch (e) {
                log.error('تحذير: فشل dual-write للجداول المنظمة:', e.message);
              }
            }
          } else writeJsonNow(snapshot);
        } catch (e) {
          log.error('خطأ: فشل حفظ البيانات:', e.message);
          // إعادة محاولة بعد ٥ ثواني بأحدث حالة، من غير ما نوقع السيرفر
          if (pendingSnapshot === null) pendingSnapshot = snapshot;
          await new Promise(r => setTimeout(r, retryMs));
        }
      }
    });
    return writeChain;
  }

  // يحوّل الحفظ المعلق على المؤقّت لكتابة فورية في السلسلة.
  function takePending() {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    if (!pendingGetDb) return;
    const getDb = pendingGetDb;
    pendingGetDb = null;
    try {
      pendingSnapshot = JSON.stringify(getDb());
    } catch (e) {
      log.error('خطأ: فشل تجهيز نسخة الحفظ:', e.message);
      return;
    }
    pumpWrites();
  }

  function scheduleWrite(getDb) {
    pendingGetDb = getDb;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { saveTimer = null; takePending(); }, 100);
  }

  // flush بيكتب أي حفظ معلق (لسه على المؤقّت أو في السلسلة) وبيستنى
  // لما يخلص فعلًا — عمره ما يلغي حفظ من غير ما يكتبه. ده اللي بيخلي
  // SIGTERM (save ثم flush) يحفظ آخر تغيير بدل ما يضيّعه.
  async function flush() {
    for (;;) {
      takePending();
      const chain = writeChain;
      await chain;
      if (!pendingGetDb && pendingSnapshot === null && !saveTimer) return;
      if (writeChain === chain && !pendingGetDb && !saveTimer) return;
    }
  }

  async function close() {
    await flush();
    if (pool) await pool.end();
  }

  return { mode, dualWrite, load, scheduleWrite, flush, close };
}

module.exports = { createStorage, CREATE_TABLE, SELECT_STATE, UPSERT_STATE };
