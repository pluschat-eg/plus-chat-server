'use strict';
// اختبارات بيانات التحديث: أقسام بالمصري، إجباري للأمان بس، Play/owner من غير APK.
const updates = require('./updates');
let passed = 0, failed = 0;
function check(name, cond, extra) {
  if (cond) { passed++; } else { failed++; console.log('FAIL', name, extra || ''); }
}

const problems = updates.validate(updates.RELEASES);
check('built-in manifest valid', problems.length === 0, problems.join('; '));

const rel = updates.loadReleases({});
check('newest first', rel[0].versionCode > rel[1].versionCode);
check('published newest is offered',
  updates.updateInfo(rel, 45, 'public').latest.version === '1.5.5');
check('no update when current is latest published',
  updates.updateInfo(rel, 66, 'public').updateAvailable === false);
check('published 1.5.5 is offered as an update',
  updates.updateInfo(rel, 45, 'public').latest.version === '1.5.5');
const older = updates.updateInfo(rel, 32, 'public');
check('update offered to older version', older.updateAvailable === true);
check('public gets apk url + sha256 + size',
  /plus-chat\.apk$/.test(older.latest.apkUrl)
  && /^[0-9a-f]{64}$/.test(older.latest.sha256) && older.latest.sizeBytes > 0);
check('notes have the three Egyptian sections',
  ['fixed', 'improved', 'added'].every(k => Array.isArray(older.latest.notes[k])
    && older.latest.notes[k].length > 0));
check('history includes old releases with dates',
  older.history.length >= 3 && older.history.every(r => r.releasedAt));

const play = updates.updateInfo(rel, 30, 'play');
check('play channel never gets an apk', play.latest.apkUrl === '' && play.latest.sha256 === '');
check('play channel gets store url', /play\.google\.com/.test(play.playUrl));
const owner = updates.updateInfo(rel, 30, 'owner');
check('owner channel never gets public apk', owner.latest.apkUrl === '');

// إجباري بس لو مشكلة أمان
const fake = [
  { version: '9.0.0', versionCode: 900, releasedAt: '2027-01-01', published: true,
    sizeBytes: 10, sha256: 'a'.repeat(64),
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v9.0.0/plus-chat.apk',
    security: false, mandatory: true,
    notes: { fixed: ['x'], improved: [], added: [] } },
];
check('mandatory without security is rejected by validate',
  updates.validate(fake).some(p => /mandatory/.test(p)));
check('mandatory without security is stripped in info',
  updates.updateInfo(fake, 1, 'public').mandatory === false);
fake[0].security = true;
check('mandatory security update is mandatory',
  updates.updateInfo(fake, 1, 'public').mandatory === true);
check('mandatory security update not forced on current version',
  updates.updateInfo(fake, 900, 'public').mandatory === false);

// تبديل البيانات من البيئة من غير تعديل كود، والغلط بيرجع للمدمجة
const envList = updates.loadReleases({ UPDATE_MANIFEST_JSON: JSON.stringify(fake) });
check('env manifest override works', envList[0].version === '9.0.0');
check('bad env manifest falls back',
  updates.loadReleases({ UPDATE_MANIFEST_JSON: '{broken' })[0].version === '1.5.5');
check('owner apk url is rejected', updates.validate([
  Object.assign({}, fake[0], { security: false, mandatory: false,
    apkUrl: 'https://github.com/pluschat-eg/plus-chat/releases/download/v9.0.0/plus-chat-owner.apk' }),
]).length > 0);

console.log('updates: ' + passed + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);
