'use strict';
/*
 * group-call-service.js — طبقة خدمة فوق group-calls.js، جاهزة للربط لاحقًا.
 *
 * ⚠️ ده أساس قابل للاختبار بس، مش مكالمات جماعية شغالة:
 *   - الملف ده مش مربوط بـ server.js ولا بأي واجهة أندرويد، ومفيش زر
 *     ولا عميل بيستخدمه لحد دلوقتي. ممنوع ادعاء إن واجهة المكالمات
 *     الجماعية شغالة.
 *   - الربط لاحقًا محتاج: endpoints/WS في السيرفر تمرر هوية موثقة،
 *     وعميل WebRTC بعدة PeerConnections (mesh)، وتجربة موبايلات حقيقية.
 *
 * اللي الطبقة دي بتضيفه فوق منطق الغرف النقي في group-calls.js:
 *   1) فرض الصلاحيات عبر callbacks من المستدعي (السيرفر) قبل الإنشاء
 *      والدعوة والقبول والإشارة:
 *        - عضوية المجموعة،
 *        - وجود الحساب وعدم حظره إداريًا وعدم كونه حسابًا رسميًا،
 *        - عدم وجود حظر متبادل بين المدعو وأي مشارك منضم،
 *        - عدم الانشغال بمكالمة فردية (1-1).
 *      المدعو غير المؤهل بيتصفّى قبل ما توصله دعوة، بسبب آمن ما
 *      بيكشفش اتجاه الحظر ولا وجود الحساب من عدمه ('unavailable').
 *   2) صندوق أحداث/إشارات لكل مستخدم (inbox) بـ cursor متزايد، وTTL،
 *      وسقف عدد، ومنع تكرار (dedupe): دعوة/قبول/رفض/مغادرة/انتهاء
 *      دعوة/انتهاء غرفة، وإشارات SDP/ICE موجهة للمستلم بس — ما بتظهرش
 *      في صندوق أي حد تاني، وبتتمسح عند انتهاء TTL أو انتهاء الغرفة
 *      أو مغادرة أي طرف من طرفي الإشارة.
 *   3) حدود طلبات (rate limits) لكل مستخدم: تحكم/إشارات/استطلاع.
 *   4) تنظيف sweep: انتهاء رنين وغرف، ومسح أحداث منتهية من الصناديق.
 *
 * عقد الـ callbacks (كلها ممكن تكون sync أو async؛ أي خطأ منها =
 * رفض آمن fail-closed من غير تسريب تفاصيل):
 *   isGroupMember(groupId, userId)      -> boolean
 *   getUser(userId)                     -> null لو مش موجود، أو كائن
 *        { adminBlocked?: boolean, official?: boolean, isOfficial?: boolean }
 *   isBlockedEither(aId, bId)           -> boolean (حظر في أي اتجاه)
 *   isBusyInOneToOneCall(userId)        -> boolean (مشغول بمكالمة فردية بس؛
 *        الانضمام لمكالمة جماعية بيتحقق منه group-calls نفسه)
 *   isOfficial(userId)                  -> boolean (اختياري، بديل/إضافة
 *        لعلم official في getUser؛ أو مرّر officialUserIds في الخيارات)
 *
 * ملحوظات ربط:
 *   - كل الدوال العامة async ما عدا sweep/stats (وawait شغال عليهم برضه).
 *   - الهوية لازم تكون موثقة من المستدعي؛ الطبقة دي ما بتعملش مصادقة.
 *   - الحالة في الذاكرة بس ونسخة سيرفر واحدة، زي group-calls بالظبط.
 *   - نادِ sweep() بمؤقّت دوري؛ ومن غيره التنظيف بيحصل كسولًا عند
 *     العمليات والاستطلاع، بس أحداث انتهاء الرنين ممكن تتأخر.
 *   - poll غير مدمّر: العميل بيحتفظ بالـ cursor ويمرره في المرة الجاية.
 *     gap:true معناها فاتته أحداث (انتهت/اتزحمت بره السقف) ولازم
 *     يعيد مزامنة حالة الغرفة بدل الاعتماد على الأحداث الفائتة.
 */
const { createGroupCalls, LIMITS: CORE_LIMITS } = require('./group-calls');

const SERVICE_LIMITS = Object.freeze({
  defaultEventTtlMs: 5 * 60 * 1000,
  defaultSignalTtlMs: 60 * 1000,
  defaultMaxInboxEntriesPerUser: 200,
  defaultMaxInboxUsers: 20000,
  defaultMaxControlRequests: 60,     // إنشاء/دعوة/قبول/رفض/مغادرة
  defaultMaxSignalRequests: 300,     // إشارات SDP/ICE (فوق حد الغرفة نفسه)
  defaultMaxPollRequests: 240,       // poll + state
  defaultRequestWindowMs: 60 * 1000,
  maxPollLimit: 100,
  defaultPollLimit: 50,
});

const EVENT_TYPES = Object.freeze([
  'group-call-invite',
  'group-call-accepted',
  'group-call-rejected',
  'group-call-left',
  'group-call-invite-expired',
  'group-call-room-ended',
  'group-call-signal',
]);

function clampInt(v, def, min, max) {
  const n = Number(v);
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, Math.floor(n)));
}

function validId(v) {
  return typeof v === 'string' && v.length >= 1
    && v.length <= CORE_LIMITS.maxIdChars && !/[\u0000-\u001f\u007f]/.test(v);
}

function fail(error, extra) { return Object.assign({ ok: false, error }, extra || {}); }
function clone(v) { return v === undefined ? v : JSON.parse(JSON.stringify(v)); }

const CALLBACK_ERROR = Symbol('callback-error');

function createGroupCallService(options) {
  const opts = options || {};
  const callbacks = opts.callbacks || {};
  const required = ['isGroupMember', 'getUser', 'isBlockedEither', 'isBusyInOneToOneCall'];
  const missing = required.filter(name => typeof callbacks[name] !== 'function');
  if (missing.length) {
    // من غير الـ callbacks دي مفيش فرض صلاحيات؛ نرفض الإنشاء بدل ما
    // نشتغل مفتوحين بالغلط.
    throw new TypeError('group-call-service: missing callbacks: ' + missing.join(', '));
  }
  const officialUserIds = new Set(
    Array.isArray(opts.officialUserIds) ? opts.officialUserIds.filter(validId) : []);

  const now = typeof opts.now === 'function' ? opts.now : () => Date.now();
  const core = opts.groupCalls || createGroupCalls(Object.assign(
    { now, idgen: opts.idgen }, opts.coreOptions || {}));
  // لو اتحقن core جاهز، لازم ساعته تكون نفس ساعة الخدمة (now) وإلا
  // انتهاء الرنين والـ TTL هيختلفوا عن بعض.

  const eventTtlMs = clampInt(opts.eventTtlMs, SERVICE_LIMITS.defaultEventTtlMs, 100, 24 * 3600000);
  const signalTtlMs = clampInt(opts.signalTtlMs, SERVICE_LIMITS.defaultSignalTtlMs, 100, 3600000);
  const maxInboxEntries = clampInt(opts.maxInboxEntriesPerUser,
    SERVICE_LIMITS.defaultMaxInboxEntriesPerUser, 1, 100000);
  const maxInboxUsers = clampInt(opts.maxInboxUsers,
    SERVICE_LIMITS.defaultMaxInboxUsers, 1, 1000000);
  const requestWindowMs = clampInt(opts.requestWindowMs,
    SERVICE_LIMITS.defaultRequestWindowMs, 100, 3600000);
  const requestCaps = {
    control: clampInt(opts.maxControlRequests, SERVICE_LIMITS.defaultMaxControlRequests, 1, 1000000),
    signal: clampInt(opts.maxSignalRequests, SERVICE_LIMITS.defaultMaxSignalRequests, 1, 1000000),
    poll: clampInt(opts.maxPollRequests, SERVICE_LIMITS.defaultMaxPollRequests, 1, 1000000),
  };

  // meta لكل غرفة أنشأتها الخدمة: مين منضم ومين بيرنّ وامتى ينتهي رنينه.
  // دي مصدر توزيع الأحداث ومسح الإشارات؛ group-calls هو مصدر الحقيقة
  // لحالة الغرفة نفسها.
  const roomsMeta = new Map(); // roomId -> meta
  // صندوق كل مستخدم: entries مرتبة بالـ cursor، وعدّاد cursor ما بيتصفرش
  // حتى لو الصندوق فضي، عشان cursor العميل ما يرجعش لورا.
  const inboxes = new Map();   // userId -> { nextCursor, entries: [], lastTouchedAt }
  const requestLog = new Map(); // `${bucket}:${userId}` -> [timestamps]

  // ---------- callbacks بأمان ----------
  async function callCb(fn, ...args) {
    try { return await fn(...args); } catch (_) { return CALLBACK_ERROR; }
  }

  // 'ok' | 'unavailable' (مش موجود/محظور إداريًا/رسمي/خطأ callback) —
  // سبب واحد آمن ما بيفرقش بين الحالات دي لغير صاحب الحساب.
  async function userStatus(userId) {
    if (officialUserIds.has(userId)) return 'unavailable';
    const user = await callCb(callbacks.getUser, userId);
    if (user === CALLBACK_ERROR || !user) return 'unavailable';
    if (user === true) {
      // شكل مختصر: موجود بس، من غير أعلام.
    } else if (typeof user === 'object') {
      if (user.adminBlocked || user.isAdminBlocked) return 'unavailable';
      if (user.official || user.isOfficial) return 'unavailable';
    } else {
      return 'unavailable';
    }
    if (typeof callbacks.isOfficial === 'function') {
      const official = await callCb(callbacks.isOfficial, userId);
      if (official === CALLBACK_ERROR || official) return 'unavailable';
    }
    return 'ok';
  }

  async function isMember(groupId, userId) {
    const r = await callCb(callbacks.isGroupMember, groupId, userId);
    return r !== CALLBACK_ERROR && !!r;
  }

  async function blockedEither(aId, bId) {
    const r = await callCb(callbacks.isBlockedEither, aId, bId);
    // خطأ الـ callback = نفترض الحظر (fail-closed) بدل ما نعدي إشارة/دعوة.
    return r === CALLBACK_ERROR ? true : !!r;
  }

  async function busyInOneToOne(userId) {
    const r = await callCb(callbacks.isBusyInOneToOneCall, userId);
    return r === CALLBACK_ERROR ? true : !!r;
  }

  // فحص الفاعل نفسه: أخطاء محددة آمنة لأنها عن حسابه هو.
  // بيرجع null لو تمام، أو كائن fail جاهز.
  async function checkActor(groupId, userId, { checkBusy = true } = {}) {
    if (!(await isMember(groupId, userId))) return fail('not-group-member');
    if ((await userStatus(userId)) !== 'ok') return fail('user-unavailable');
    if (checkBusy && (await busyInOneToOne(userId))) return fail('busy-in-one-to-one-call');
    return null;
  }

  // تصفية مدعوين: المؤهلين بس يعدّوا، والباقي بأسباب آمنة.
  // joinedIds = المنضمون حاليًا (الحظر ضد أي واحد فيهم بيمنع الدعوة).
  async function filterInvitees(groupId, inviteeIds, joinedIds, selfId) {
    const eligible = [], skipped = [], seen = new Set();
    for (const userId of inviteeIds) {
      if (!validId(userId)) { skipped.push({ userId: String(userId), reason: 'invalid-id' }); continue; }
      if (userId === selfId) { skipped.push({ userId, reason: 'self' }); continue; }
      if (seen.has(userId)) { skipped.push({ userId, reason: 'duplicate' }); continue; }
      seen.add(userId);
      if (joinedIds.includes(userId)) { skipped.push({ userId, reason: 'already-joined' }); continue; }
      if (!(await isMember(groupId, userId))) {
        skipped.push({ userId, reason: 'not-group-member' }); continue;
      }
      if ((await userStatus(userId)) !== 'ok') {
        skipped.push({ userId, reason: 'unavailable' }); continue;
      }
      let blocked = false;
      for (const joinedId of joinedIds) {
        if (joinedId !== userId && await blockedEither(joinedId, userId)) { blocked = true; break; }
      }
      // الحظر قبل الانشغال عمدًا: المحظور ما يعرفش إن الطرف التاني مشغول.
      if (blocked) { skipped.push({ userId, reason: 'unavailable' }); continue; }
      if (await busyInOneToOne(userId)) { skipped.push({ userId, reason: 'busy' }); continue; }
      eligible.push(userId);
    }
    return { eligible, skipped };
  }

  // ---------- حدود الطلبات ----------
  function checkRate(bucket, userId) {
    const t = now();
    const key = bucket + ':' + userId;
    let log = requestLog.get(key);
    if (!log) { log = []; requestLog.set(key, log); }
    while (log.length && log[0] <= t - requestWindowMs) log.shift();
    if (log.length >= requestCaps[bucket]) {
      return fail('rate-limit', { retryAfterMs: Math.max(1, log[0] + requestWindowMs - t) });
    }
    log.push(t);
    return null;
  }

  // ---------- صندوق الأحداث ----------
  function inboxFor(userId, create) {
    let box = inboxes.get(userId);
    if (!box && create) {
      if (inboxes.size >= maxInboxUsers) return null; // سقف ذاكرة؛ sweep بيحرر
      box = { nextCursor: 1, entries: [], lastTouchedAt: now() };
      inboxes.set(userId, box);
    }
    return box || null;
  }

  function purgeExpiredEntries(box, t) {
    const before = box.entries.length;
    if (before) box.entries = box.entries.filter(e => e.expiresAt > t);
    return before - box.entries.length;
  }

  // إدخال حدث لصندوق مستخدم واحد. dedupeKey بيمنع تكرار نفس الحدث
  // المنطقي (إشارة بنفس seq، انتهاء غرفة، انتهاء رنين بنفس موعده).
  function enqueue(userId, entry) {
    const t = now();
    const box = inboxFor(userId, true);
    if (!box) return null;
    purgeExpiredEntries(box, t);
    if (entry.dedupeKey && box.entries.some(e => e.dedupeKey === entry.dedupeKey)) {
      return null;
    }
    const stored = Object.assign({}, entry, {
      cursor: box.nextCursor++,
      at: entry.at === undefined ? t : entry.at,
      expiresAt: entry.expiresAt === undefined
        ? t + (entry.type === 'group-call-signal' ? signalTtlMs : eventTtlMs)
        : entry.expiresAt,
    });
    if (stored.payload !== undefined) stored.payload = clone(stored.payload);
    box.entries.push(stored);
    while (box.entries.length > maxInboxEntries) box.entries.shift(); // الأقدم بره
    box.lastTouchedAt = t;
    return stored.cursor;
  }

  function enqueueMany(userIds, entry) {
    for (const userId of new Set(userIds)) enqueue(userId, entry);
  }

  // مسح إشارات SDP/ICE من كل الصناديق: لغرفة كلها، أو اللي تخص مستخدم
  // في غرفة (مغادرة). ده اللي بيضمن إن SDP ما يعيشش بعد انتهاء الغرفة.
  function purgeSignals(roomId, involvingUserId) {
    let purged = 0;
    for (const box of inboxes.values()) {
      const before = box.entries.length;
      box.entries = box.entries.filter(e => !(
        e.type === 'group-call-signal' && e.roomId === roomId
        && (involvingUserId === undefined
          || e.fromId === involvingUserId || e.toId === involvingUserId)));
      purged += before - box.entries.length;
    }
    return purged;
  }

  // ---------- مزامنة meta مع group-calls ----------
  function syncMetaFromRoom(meta, room) {
    if (!room || !Array.isArray(room.participants)) return;
    meta.joined = new Set();
    meta.ringing = new Map();
    for (const p of room.participants) {
      if (p.state === 'joined') meta.joined.add(p.userId);
      else if (p.state === 'ringing') meta.ringing.set(p.userId, p.ringExpiresAt);
      meta.expired.delete(p.userId); // إعادة دعوة/قبول بيلغي علامة الانتهاء
    }
    meta.kind = room.kind;
  }

  function emitInviteExpired(meta, userId, ringExpiresAt) {
    enqueueMany([...meta.joined, userId], {
      type: 'group-call-invite-expired',
      roomId: meta.roomId, groupId: meta.groupId, userId,
      dedupeKey: `invite-expired:${meta.roomId}:${userId}:${ringExpiresAt}`,
    });
  }

  // رنين انتهى ولسه ما اتبلّغش (group-calls بيكتشفه كسولًا من غير ما
  // يبلّغ إلا في sweep؛ هنا بنبلّغ قبل أي عملية على الغرفة).
  function syncExpiredInvites(meta) {
    const t = now();
    for (const [userId, ringExpiresAt] of [...meta.ringing]) {
      if (ringExpiresAt !== null && ringExpiresAt !== undefined && ringExpiresAt <= t) {
        meta.ringing.delete(userId);
        meta.expired.add(userId);
        emitInviteExpired(meta, userId, ringExpiresAt);
      }
    }
  }

  // إنهاء غرفة من ناحية الخدمة: مسح إشاراتها أولًا، بعدين حدث انتهاء
  // لكل المعنيين المعروفين (منضمين + بيرنّوا)، مرة واحدة بس.
  function finalizeRoomEnded(meta, recipients) {
    if (!meta || meta.ended) return 0;
    meta.ended = true;
    const purged = purgeSignals(meta.roomId);
    const to = recipients || [...meta.joined, ...meta.ringing.keys()];
    enqueueMany(to, {
      type: 'group-call-room-ended',
      roomId: meta.roomId, groupId: meta.groupId, kind: meta.kind,
      dedupeKey: `room-ended:${meta.roomId}`,
    });
    roomsMeta.delete(meta.roomId);
    return purged;
  }

  // لو الغرفة اختفت من group-calls (عمر/فراغ/تنظيف كسول) والخدمة لسه
  // فاكراها، نقفلها عندنا ونبلّغ. بيرجع true لو الغرفة لسه عايشة.
  function reconcileRoom(meta) {
    if (!meta) return false;
    const st = core.state(meta.roomId, meta.creatorId);
    if (!st.ok) { finalizeRoomEnded(meta); return false; }
    return true;
  }

  function metaOrFail(roomId) {
    if (!validId(roomId)) return null;
    const meta = roomsMeta.get(roomId);
    if (!meta) return null;
    syncExpiredInvites(meta);
    if (!reconcileRoom(meta)) return null;
    return meta;
  }

  function emitInvites(meta, fromId, invitedIds) {
    for (const userId of invitedIds) {
      const ringExpiresAt = meta.ringing.get(userId);
      enqueue(userId, {
        type: 'group-call-invite',
        roomId: meta.roomId, groupId: meta.groupId, kind: meta.kind,
        fromId, ringExpiresAt: ringExpiresAt === undefined ? null : ringExpiresAt,
        // حدث الدعوة ما يعيشش بعد انتهاء الرنين نفسه.
        expiresAt: Math.min(now() + eventTtlMs,
          ringExpiresAt === undefined || ringExpiresAt === null
            ? now() + eventTtlMs : ringExpiresAt),
        dedupeKey: `invite:${meta.roomId}:${userId}:${ringExpiresAt}:${++meta.transition}`,
      });
    }
  }

  function validateInviteeInput(inviteeIds) {
    if (inviteeIds === undefined || inviteeIds === null) return [];
    if (!Array.isArray(inviteeIds) || inviteeIds.length > CORE_LIMITS.maxInviteBatch) return null;
    return inviteeIds;
  }

  // ---------- العمليات ----------
  async function createCall(input) {
    const { groupId, creatorId } = input || {};
    let { kind } = input || {};
    if (kind === 'voice') kind = 'audio';
    if (!validId(groupId) || !validId(creatorId)) return fail('invalid-id');
    if (kind !== 'video' && kind !== 'audio') return fail('invalid-kind');
    const inviteeIds = validateInviteeInput(input && input.inviteeIds);
    if (inviteeIds === null) return fail('invite-batch-too-large');
    const rate = checkRate('control', creatorId);
    if (rate) return rate;

    const actorError = await checkActor(groupId, creatorId);
    if (actorError) return actorError;

    const { eligible, skipped } = await filterInvitees(
      groupId, inviteeIds, [creatorId], creatorId);

    const created = core.createRoom({ groupId, creatorId, kind, inviteeIds: eligible });
    if (!created.ok) {
      // room-exists/already-in-call/too-many-rooms: حالة الغرفة الموجودة
      // بتترجع بس لو group-calls قرر إن العارض مشارك/مدعو، وإلا أعداد بس.
      return created;
    }
    const meta = {
      roomId: created.room.roomId, groupId, kind,
      creatorId, createdAt: created.room.createdAt,
      joined: new Set([creatorId]), ringing: new Map(), expired: new Set(),
      ended: false, transition: 0,
    };
    roomsMeta.set(meta.roomId, meta);
    syncMetaFromRoom(meta, created.room);
    emitInvites(meta, creatorId, created.invites);
    return {
      ok: true,
      room: created.room,
      invites: created.invites,
      skipped: skipped.concat(created.skipped),
    };
  }

  async function invite(roomId, byId, inviteeIds) {
    if (!validId(byId)) return fail('invalid-id');
    const list = validateInviteeInput(inviteeIds);
    if (list === null) return fail('invite-batch-too-large');
    const rate = checkRate('control', byId);
    if (rate) return rate;
    const meta = metaOrFail(roomId);
    if (!meta) return fail('room-not-found');
    if (!meta.joined.has(byId)) return fail('not-joined');

    const actorError = await checkActor(meta.groupId, byId);
    if (actorError) return actorError;

    const { eligible, skipped } = await filterInvitees(
      meta.groupId, list, [...meta.joined], byId);
    // اللي بيرنّ أصلًا: group-calls هيقوله already-ringing في skipped.
    const result = core.invite(roomId, byId, eligible);
    if (!result.ok) {
      if (result.error === 'room-not-found') finalizeRoomEnded(meta);
      return result;
    }
    syncMetaFromRoom(meta, result.room);
    emitInvites(meta, byId, result.invited);
    return {
      ok: true, invited: result.invited,
      skipped: skipped.concat(result.skipped), room: result.room,
    };
  }

  async function accept(roomId, userId) {
    if (!validId(userId)) return fail('invalid-id');
    const rate = checkRate('control', userId);
    if (rate) return rate;
    const meta = metaOrFail(roomId);
    if (!meta) return fail('room-not-found');
    if (!meta.ringing.has(userId)) {
      // مش بيرنّ: نرد من meta من غير ما ننادي accept في الأساس،
      // عشان القبول ما يحصلش أبدًا من غير فحوص الصلاحيات اللي تحت.
      if (meta.joined.has(userId)) return fail('already-joined');
      if (meta.expired.has(userId)) return fail('invite-expired');
      return fail('invite-not-active');
    }
    // إعادة فحص كاملة وقت القبول: العضوية/الحظر/الانشغال ممكن يكونوا
    // اتغيروا بعد الدعوة.
    const actorError = await checkActor(meta.groupId, userId);
    if (actorError) return actorError;
    for (const peerId of meta.joined) {
      if (await blockedEither(peerId, userId)) return fail('unavailable');
    }

    const result = core.accept(roomId, userId);
    if (!result.ok) {
      if (result.error === 'room-not-found') finalizeRoomEnded(meta);
      return result;
    }
    syncMetaFromRoom(meta, result.room);
    enqueueMany([...meta.joined, ...meta.ringing.keys()].filter(id => id !== userId), {
      type: 'group-call-accepted',
      roomId: meta.roomId, groupId: meta.groupId, kind: meta.kind,
      userId, joinedIds: [...meta.joined],
      dedupeKey: `accepted:${meta.roomId}:${userId}:${++meta.transition}`,
    });
    return result;
  }

  async function reject(roomId, userId) {
    if (!validId(userId)) return fail('invalid-id');
    const rate = checkRate('control', userId);
    if (rate) return rate;
    const meta = metaOrFail(roomId);
    if (!meta) return fail('room-not-found');
    // الرفض مخرج آمن: من غير فحص عضوية/حظر/انشغال.
    const result = core.reject(roomId, userId);
    if (!result.ok) {
      if (result.error === 'room-not-found') finalizeRoomEnded(meta);
      return result;
    }
    meta.ringing.delete(userId);
    enqueueMany([...meta.joined], {
      type: 'group-call-rejected',
      roomId: meta.roomId, groupId: meta.groupId, userId,
      dedupeKey: `rejected:${meta.roomId}:${userId}:${++meta.transition}`,
    });
    return result;
  }

  async function leave(roomId, userId) {
    if (!validId(userId)) return fail('invalid-id');
    const rate = checkRate('control', userId);
    if (rate) return rate;
    const meta = metaOrFail(roomId);
    if (!meta) return fail('room-not-found');
    const wasJoined = meta.joined.has(userId);
    const wasRinging = meta.ringing.has(userId);
    const knownBefore = [...meta.joined, ...meta.ringing.keys()];
    // المغادرة مخرج آمن دايمًا: من غير فحص عضوية/حظر/انشغال.
    const result = core.leave(roomId, userId);
    if (!result.ok) {
      if (result.error === 'room-not-found') finalizeRoomEnded(meta);
      return result;
    }
    // إشارات الطرف المغادر ما تعيشش بعده في أي صندوق.
    purgeSignals(meta.roomId, userId);
    meta.joined.delete(userId);
    meta.ringing.delete(userId);
    if (result.roomEnded) {
      finalizeRoomEnded(meta, knownBefore);
      return result;
    }
    if (wasJoined) {
      enqueueMany([...meta.joined, ...meta.ringing.keys()], {
        type: 'group-call-left',
        roomId: meta.roomId, groupId: meta.groupId, userId,
        joinedIds: [...meta.joined],
        dedupeKey: `left:${meta.roomId}:${userId}:${++meta.transition}`,
      });
    } else if (wasRinging) {
      // مغادرة اللي بيرنّ = رفض في group-calls.
      enqueueMany([...meta.joined], {
        type: 'group-call-rejected',
        roomId: meta.roomId, groupId: meta.groupId, userId,
        dedupeKey: `rejected:${meta.roomId}:${userId}:${++meta.transition}`,
      });
    }
    return result;
  }

  async function signal(roomId, fromId, toId, type, payload) {
    if (!validId(fromId) || !validId(toId)) return fail('invalid-id');
    const rate = checkRate('signal', fromId);
    if (rate) return rate;
    const meta = metaOrFail(roomId);
    if (!meta) return fail('room-not-found');
    if (!meta.joined.has(fromId)) return fail('not-joined');
    if (fromId === toId) return fail('signal-to-self');
    if (!meta.joined.has(toId)) return fail('peer-not-joined');

    // إعادة فحص وقت الإشارة: عضوية الطرفين، وجودهم/رسمي/حظر إداري،
    // حظر متبادل، وانشغال فردي. أسباب الطرف التاني عامة وآمنة.
    if (!(await isMember(meta.groupId, fromId))) return fail('not-group-member');
    if (!(await isMember(meta.groupId, toId))) return fail('peer-unavailable');
    if ((await userStatus(fromId)) !== 'ok') return fail('user-unavailable');
    if ((await userStatus(toId)) !== 'ok') return fail('peer-unavailable');
    if (await blockedEither(fromId, toId)) return fail('unavailable');
    if (await busyInOneToOne(fromId)) return fail('busy-in-one-to-one-call');
    if (await busyInOneToOne(toId)) return fail('peer-unavailable');

    const result = core.signal(roomId, fromId, toId, type, payload);
    if (!result.ok) {
      if (result.error === 'room-not-found') finalizeRoomEnded(meta);
      return result;
    }
    // الإشارة بتروح لصندوق المستلم بس، وSDP ما بيرجعش للمرسل في الرد.
    const cursor = enqueue(toId, {
      type: 'group-call-signal',
      roomId: meta.roomId, groupId: meta.groupId,
      fromId, toId, signalType: type,
      payload: result.message.payload, seq: result.message.seq,
      dedupeKey: `signal:${meta.roomId}:${result.message.seq}`,
    });
    if (cursor === null) return fail('inbox-full');
    return {
      ok: true, deliverTo: toId, seq: result.message.seq,
      at: result.message.at, cursor,
    };
  }

  async function getState(roomId, viewerId) {
    if (!validId(viewerId)) return fail('invalid-id');
    const rate = checkRate('poll', viewerId);
    if (rate) return rate;
    const meta = metaOrFail(roomId);
    if (!meta) return fail('room-not-found');
    // غير العضو ما يعرفش أصلًا إن الغرفة موجودة.
    if (!(await isMember(meta.groupId, viewerId))) return fail('room-not-found');
    const result = core.state(roomId, viewerId);
    if (!result.ok) { finalizeRoomEnded(meta); return result; }
    return result;
  }

  // استطلاع صندوق المستخدم. الإشارات بتتعاد مراجعتها وقت التسليم:
  // غرفة انتهت أو طرف غادر = الإشارة تتمسح وما تتسلمش.
  async function poll(userId, pollOpts) {
    if (!validId(userId)) return fail('invalid-id');
    const rate = checkRate('poll', userId);
    if (rate) return rate;
    const o = pollOpts || {};
    const afterCursor = o.afterCursor === undefined ? 0 : Number(o.afterCursor);
    if (!Number.isInteger(afterCursor) || afterCursor < 0) return fail('invalid-cursor');
    const limit = clampInt(o.limit, SERVICE_LIMITS.defaultPollLimit, 1, SERVICE_LIMITS.maxPollLimit);

    const t = now();
    const box = inboxFor(userId, false);
    if (!box) {
      return { ok: true, events: [], nextCursor: afterCursor, hasMore: false, gap: afterCursor > 0 };
    }
    purgeExpiredEntries(box, t);

    // مراجعة إشارات هذا الصندوق قبل التسليم.
    const staleRooms = new Set();
    box.entries = box.entries.filter(e => {
      if (e.type !== 'group-call-signal') return true;
      const meta = roomsMeta.get(e.roomId);
      if (!meta || meta.ended) return false;
      if (!meta.joined.has(e.fromId) || !meta.joined.has(e.toId)) return false;
      if (!core.state(e.roomId, e.toId).ok) { staleRooms.add(e.roomId); return false; }
      return true;
    });
    for (const roomId of staleRooms) {
      const meta = roomsMeta.get(roomId);
      if (meta) finalizeRoomEnded(meta);
    }
    // finalize ممكن يكون ضاف حدث انتهاء لنفس الصندوق؛ الترتيب بالـ cursor.
    box.entries.sort((a, b) => a.cursor - b.cursor);

    const lastIssued = box.nextCursor - 1;
    // cursor أكبر من آخر صادر = الصندوق اتصفّر تحت ضغط ذاكرة؛ نرجع
    // المحتفظ بيه من الأول مع gap عشان العميل يعيد المزامنة وما يضيعش.
    const eligible = afterCursor > lastIssued
      ? box.entries.slice()
      : box.entries.filter(e => e.cursor > afterCursor);
    const page = eligible.slice(0, limit);
    const firstRetained = box.entries.length ? box.entries[0].cursor : null;
    const gap = afterCursor > lastIssued
      || (lastIssued > afterCursor
        && (firstRetained === null || firstRetained > afterCursor + 1));
    const nextCursor = page.length
      ? page[page.length - 1].cursor
      : Math.max(afterCursor, Math.min(lastIssued, afterCursor + eligible.length));
    box.lastTouchedAt = t;
    return {
      ok: true,
      events: page.map(e => {
        const copy = clone(e);
        delete copy.dedupeKey; // مفتاح داخلي، ما يطلعش بره
        return copy;
      }),
      nextCursor: page.length ? nextCursor : (gap && !eligible.length
        ? Math.max(afterCursor, lastIssued) : nextCursor),
      hasMore: eligible.length > page.length,
      gap,
    };
  }

  // تنظيف دوري: غرف/رنين من group-calls + أحداث منتهية + سجلات طلبات.
  function sweep() {
    const t = now();
    const coreEvents = core.sweep();
    let purgedSignals = 0;

    for (const { roomId, userId } of coreEvents.expiredInvites) {
      const meta = roomsMeta.get(roomId);
      if (!meta) continue;
      const ringExpiresAt = meta.ringing.get(userId);
      meta.ringing.delete(userId);
      meta.expired.add(userId);
      emitInviteExpired(meta, userId,
        ringExpiresAt === undefined ? t : ringExpiresAt);
    }
    for (const roomId of coreEvents.endedRooms) {
      const meta = roomsMeta.get(roomId);
      if (meta) purgedSignals += finalizeRoomEnded(meta);
    }
    // غرف اختفت كسولًا من غير ما sweep يبلّغ (اتقفلت بعملية سابقة).
    for (const meta of [...roomsMeta.values()]) {
      if (!core.state(meta.roomId, meta.creatorId).ok) {
        purgedSignals += finalizeRoomEnded(meta);
      }
    }

    let purgedEntries = 0;
    for (const box of inboxes.values()) purgedEntries += purgeExpiredEntries(box, t);
    // تحرير صناديق فاضية خاملة بس تحت ضغط سقف المستخدمين، الأقدم أولًا؛
    // والـ cursor القديم هيبان gap عند الاستطلاع الجاي.
    if (inboxes.size >= maxInboxUsers) {
      const idle = [...inboxes.entries()]
        .filter(([, box]) => !box.entries.length && t - box.lastTouchedAt > eventTtlMs)
        .sort((a, b) => a[1].lastTouchedAt - b[1].lastTouchedAt);
      for (const [userId] of idle) {
        if (inboxes.size < maxInboxUsers) break;
        inboxes.delete(userId);
      }
    }
    for (const [key, log] of [...requestLog]) {
      while (log.length && log[0] <= t - requestWindowMs) log.shift();
      if (!log.length) requestLog.delete(key);
    }
    return {
      expiredInvites: coreEvents.expiredInvites,
      endedRooms: coreEvents.endedRooms,
      purgedEntries,
      purgedSignals,
    };
  }

  // أعداد بس، من غير ids ولا SDP.
  function stats() {
    let entries = 0, signalEntries = 0;
    for (const box of inboxes.values()) {
      entries += box.entries.length;
      signalEntries += box.entries.filter(e => e.type === 'group-call-signal').length;
    }
    return Object.assign(core.stats(), {
      trackedRooms: roomsMeta.size,
      inboxUsers: inboxes.size,
      inboxEntries: entries,
      signalEntries,
    });
  }

  // هل المستخدم منضم فعليًا لمكالمة جماعية دلوقتي؟ السيرفر بيستخدمها
  // عشان يمنع مكالمة فردية فوق جماعية (والعكس عبر callback الانشغال).
  function isJoined(userId) {
    if (!validId(userId)) return false;
    for (const meta of [...roomsMeta.values()]) {
      if (!meta.joined.has(userId)) continue;
      if (core.state(meta.roomId, userId).ok) return true;
      finalizeRoomEnded(meta);
    }
    return false;
  }

  return {
    createCall, invite, accept, reject, leave, signal,
    getState, poll, sweep, stats, isJoined,
  };
}

module.exports = { createGroupCallService, SERVICE_LIMITS, EVENT_TYPES };
