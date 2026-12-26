// أداة ترحيل الجداول المنظمة (v1.1.0) — تشغيل يدوي صريح بس،
// السيرفر ما بيشغّلهاش لوحده أبدًا.
//
//   DATABASE_URL=... node migrate-relational.js            # dry-run: أعداد بس
//   DATABASE_URL=... node migrate-relational.js --apply    # نسخة احتياطية + ترحيل + تحقق
//   DATABASE_URL=... node migrate-relational.js --rollback # حذف الجداول المنظمة بس
//
// الترحيل ما بيلمسش pluschat_state (مصدر الحقيقة الحالي)؛ بيبني
// مرآة منظمة + جدول media منفصل، وبيعمل جدول نسخة احتياطية
// pluschat_state_backup_<timestamp> قبل أي حاجة، وكل ده في
// transaction واحدة فالفشل = rollback كامل.
const { entityRows, countsOf, migrate, rollback } = require('./relational');

async function main() {
  const url = process.env.DATABASE_URL || '';
  if (!url) { console.error('DATABASE_URL مش مضبوطة'); process.exit(2); }
  const { Pool } = require('pg');
  const pool = new Pool({ connectionString: url, max: 1 });
  const client = await pool.connect();
  const query = (sql, params) => client.query(sql, params);
  try {
    if (process.argv.includes('--rollback')) {
      await rollback(query);
      console.log('rollback تمام: اتشالت الجداول المنظمة، الحالة والنسخ الاحتياطية زي ما هما');
      return;
    }
    if (!process.argv.includes('--apply')) {
      const r = await query('SELECT data FROM pluschat_state WHERE id = 1');
      if (!r.rows.length) { console.error('مفيش صف حالة'); process.exit(1); }
      const counts = countsOf(entityRows(r.rows[0].data));
      console.log('dry-run — اللي هيترحل:', JSON.stringify(counts));
      console.log('للتنفيذ الفعلي: node migrate-relational.js --apply');
      return;
    }
    const res = await migrate(query);
    console.log('ترحيل تمام. نسخة احتياطية:', res.backupTable);
    console.log('الأعداد:', JSON.stringify(res.counts));
    console.log('لتفعيل dual-write المستمر: PLUSCHAT_RELATIONAL_DUAL_WRITE=1');
  } finally {
    client.release();
    await pool.end();
  }
}
main().catch(e => { console.error('فشل:', e.message); process.exit(1); });
