// طبقة تخزين بلس شات: PostgreSQL لو DATABASE_URL موجودة، وملف JSON لو مش موجودة.
// التصميم: جدول واحد pluschat_state بصف واحد JSONB فيه حالة السيرفر كلها،
// عشان سلوك الـAPI يفضل زي ما هو بالظبط والترحيل من JSON يبقى آمن ومرة واحدة.
// v1.1.0: مرآة جداول منظمة + جدول media منفصل (relational.js) كـ
// dual-write اختياري بمتغير PLUSCHAT_RELATIONAL_DUAL_WRITE=1 —
// مقفول افتراضيًا عمدًا: الحالة JSONB مصدر الحقيقة، وتفعيل المرآة
// على بيانات حية قرار صريح بعد نسخة احتياطية (migrate-relational.js).
// v1.5.6 (أداء الحفظ): الحالة كلها صف JSONB واحد، فكل كتابة بتسلسل
// الحالة كلها وتعمل UPSERT كامل. عشان نقلل الكتابات بأمان:
//  - تجميع (debounce) ٥٠٠ms بدل ١٠٠ms: دفعة تغييرات متقاربة بتتكتب مرة.
//  - حد أقصى للانتظار (max-wait) ٢٠٠٠ms من أول تغيير معلق: حتى لو
//    التغييرات ما وقفتش، الحفظ ما يتأخرش للأبد (قبل كده المؤقّت كان
//    بيتصفّر مع كل تغيير فممكن الحفظ يتأجل بلا حد تحت حمل مستمر).
//  - تخطي الكتابة لو اللقطة مطابقة لآخر مكتوبة (بصمة SHA-256 + طول)،
//    فـsave() المتكررة من غير تغيير فعلي ما تكلفش UPSERT كامل.
//  - flush()/SIGTERM بيكتب آخر تغيير فورًا زي ما هو (بيتجاوز المؤقّت).
// المقايضة الصريحة: تغيير وحيد معزول ممكن يستنى لحد ٥٠٠ms قبل ما
// يتحفظ (كان ١٠٠ms)، وتحت حمل مستمر أقصى تأخير ٢٠٠٠ms. انقطاع مفاجئ
// (قتل قسري/انهيار) في النافذة دي ممكن يضيّع آخر تغييرات، لكن الإغلاق
// الطبيعي SIGTERM بيحفظها بالـflush.
const fs = require('fs');
const crypto = require('crypto');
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
  // مهلة التجميع وحد الانتظار الأقصى (قابلة للضبط في الاختبارات بس؛
  // السيرفر بيستخدم الافتراضي). قيم غير صالحة ترجع للافتراضي.
  const msOpt = (v, dflt) => (Number.isFinite(v) && v >= 0 ? v : dflt);
  const debounceMs = msOpt(opts.debounceMs, 500);
  const maxWaitMs = msOpt(opts.maxWaitMs, 2000);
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
  // وقت أول تغيير في الدفعة المعلقة الحالية: منه بيتحسب max-wait،
  // وبيتصفّر لما الدفعة تتاخد للكتابة (takePending).
  let firstPendingAt = null;
  // بصمة آخر لقطة اتكتبت فعلًا (أو اتحملت من التخزين): لو اللقطة
  // الجديدة مطابقة، الكتابة بتتخطى. بنخزن بصمة+طول مش اللقطة نفسها
  // عشان ما نضاعفش ذاكرة الحالة. ترتيب مفاتيح مختلف = بصمة مختلفة
  // = كتابة (اتجاه آمن: عمرنا ما نتخطى تغيير حقيقي).
  let lastWrittenHash = null;
  let lastWrittenLength = -1;
  // dual-write فشل بعد ما الحفظ الأساسي نجح: اللقطة «مكتوبة» أساسيًا
  // لكن المرآة لسه محتاجة إعادة، فتخطي غير المتغير ما يلغيهاش.
  let dualPending = false;
  const stats = { scheduled: 0, writes: 0, bytesWritten: 0, skipped: 0 };

  function fingerprint(snapshot) {
    return crypto.createHash('sha256').update(snapshot).digest('hex');
  }
  function markWritten(snapshot) {
    lastWrittenHash = fingerprint(snapshot);
    lastWrittenLength = snapshot.length;
  }
  function isUnchanged(snapshot, hash) {
    return lastWrittenHash !== null
      && snapshot.length === lastWrittenLength
      && hash === lastWrittenHash;
  }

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
      return { data: Object.assign(empty, parse(dataFile)), existed: true, mainOk: true };
    } catch (e) {
      if (e.code !== 'ENOENT') {
        log.error('تحذير: ملف البيانات الأساسي تالف، بنحاول النسخة الاحتياطية:', e.message);
        try {
          const data = Object.assign(empty, parse(dataFile + '.bak'));
          log.error('تم استرجاع البيانات من النسخة الاحتياطية .bak');
          // mainOk=false: الملف الأساسي تالف، فأول حفظ لازم يكتب حتى
          // لو الحالة ما اتغيرتش عن المسترجعة (عشان يصلّح الأساسي).
          return { data, existed: true, mainOk: false };
        } catch (e2) {
          if (e2.code !== 'ENOENT')
            log.error('تحذير: النسخة الاحتياطية كمان تالفة، بنبدأ ببيانات فاضية:', e2.message);
        }
      }
    }
    return { data: empty, existed: false, mainOk: false };
  }

  // بترجع { data, migrated } — في وضع Postgres: لو الجدول فيه بيانات تستخدمها،
  // ولو فاضي ترحّل بيانات ملف JSON الحالي مرة واحدة وتحفظها.
  async function load() {
    const file = loadJsonFile();
    if (mode === 'json') {
      // خط الأساس لتخطي غير المتغير: بس لو الملف الأساسي نفسه سليم.
      if (file.mainOk) markWritten(JSON.stringify(file.data));
      return { data: file.data, migrated: false };
    }
    pool = poolFactory(databaseUrl);
    pool.on('error', (e) => log.error('خطأ في اتصال قاعدة البيانات:', e.message));
    await pool.query(CREATE_TABLE);
    const r = await pool.query(SELECT_STATE);
    if (r.rows.length && r.rows[0].data && typeof r.rows[0].data === 'object') {
      log.log('التخزين: PostgreSQL (بيانات موجودة، مفيش ترحيل)');
      markWritten(JSON.stringify(r.rows[0].data));
      return { data: r.rows[0].data, migrated: false };
    }
    const snapshot = JSON.stringify(file.data);
    await pool.query(UPSERT_STATE, [snapshot]);
    markWritten(snapshot);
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

  async function writeDual(snapshot) {
    // المرآة المنظمة ما توقعش الحفظ الأساسي أبدًا: فشلها بيتسجل
    // وبيتعاد في الحفظ اللي بعده (dualPending بيمنع تخطيه).
    try {
      if (!dualWriter)
        dualWriter = createDualWriter({
          query: (sql, params) => pool.query(sql, params), log });
      await dualWriter.write(JSON.parse(snapshot));
      dualPending = false;
    } catch (e) {
      dualPending = true;
      log.error('تحذير: فشل dual-write للجداول المنظمة:', e.message);
    }
  }

  function pumpWrites() {
    writeChain = writeChain.then(async () => {
      while (pendingSnapshot !== null) {
        const snapshot = pendingSnapshot;
        pendingSnapshot = null;
        // التخطي بيتحسم هنا لحظة الكتابة مش وقت الجدولة: لقطة أحدث
        // ممكن ترجع بالحالة لآخر مكتوبة بعد ما لقطة وسيطة اتعلقت،
        // ولازم الوسيطة ما تتكتبش فوقها. ولو المرآة لسه معلقة
        // بنعيدها لوحدها من غير UPSERT أساسي مكرر.
        const hash = fingerprint(snapshot);
        if (isUnchanged(snapshot, hash)) {
          if (dualWrite && dualPending) await writeDual(snapshot);
          else stats.skipped++;
          continue;
        }
        try {
          if (mode === 'postgres') {
            await pool.query(UPSERT_STATE, [snapshot]);
            lastWrittenHash = hash; lastWrittenLength = snapshot.length;
            stats.writes++; stats.bytesWritten += Buffer.byteLength(snapshot);
            if (dualWrite) await writeDual(snapshot);
          } else {
            writeJsonNow(snapshot);
            lastWrittenHash = hash; lastWrittenLength = snapshot.length;
            stats.writes++; stats.bytesWritten += Buffer.byteLength(snapshot);
          }
        } catch (e) {
          log.error('خطأ: فشل حفظ البيانات:', e.message);
          // إعادة محاولة بعد ٥ ثواني بأحدث حالة، من غير ما نوقع السيرفر.
          // لو وصلت لقطة أحدث أثناء الفشل هي اللي تتكتب (الأحدث يكسب).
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
    firstPendingAt = null;
    if (!pendingGetDb) return;
    const getDb = pendingGetDb;
    pendingGetDb = null;
    try {
      // الأحدث يكسب: لقطة معلقة لسه ما اتكتبتش بتستبدل، فالدفعة
      // كلها بتتكتب مرة واحدة بأحدث حالة (تسلسل واحد وقت الأخذ بس،
      // مش مع كل scheduleWrite).
      pendingSnapshot = JSON.stringify(getDb());
    } catch (e) {
      log.error('خطأ: فشل تجهيز نسخة الحفظ:', e.message);
      return;
    }
    pumpWrites();
  }

  function scheduleWrite(getDb) {
    stats.scheduled++;
    pendingGetDb = getDb;
    const now = Date.now();
    if (firstPendingAt === null) firstPendingAt = now;
    // debounce بيتصفّر مع كل تغيير، لكن max-wait بيحسب من أول تغيير
    // في الدفعة: المهلة هي الأقصر من الاتنين، فالحفظ عمره ما يتأخر
    // عن maxWaitMs حتى لو التغييرات استمرت من غير توقف.
    const delay = Math.max(0,
      Math.min(debounceMs, maxWaitMs - (now - firstPendingAt)));
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { saveTimer = null; takePending(); }, delay);
  }

  // flush بيكتب أي حفظ معلق (لسه على المؤقّت أو في السلسلة) وبيستنى
  // لما يخلص فعلًا — عمره ما يلغي حفظ من غير ما يكتبه. ده اللي بيخلي
  // SIGTERM (save ثم flush) يحفظ آخر تغيير بدل ما يضيّعه.
  async function flush() {
    for (;;) {
      takePending();
      await writeChain;
      // تغيير وصل أثناء الكتابة: لفة تانية تكتبه قبل ما نرجع
      if (!pendingGetDb && pendingSnapshot === null && !saveTimer) return;
    }
  }

  async function close() {
    await flush();
    if (pool) await pool.end();
  }

  // عدّادات تشغيلية (جدولة/كتابات فعلية/بايتات/متخطاة) للقياس
  // والاختبارات — أعداد بس، من غير أي محتوى من الحالة.
  function statsSnapshot() { return { ...stats, debounceMs, maxWaitMs }; }

  return { mode, dualWrite, load, scheduleWrite, flush, close,
    stats: statsSnapshot };
}

module.exports = { createStorage, CREATE_TABLE, SELECT_STATE, UPSERT_STATE };
