'use strict';
/*
 * group-calls.js — أساس إشارة (signaling) المكالمات الجماعية بنمط mesh.
 *
 * ⚠️ ده أساس قابل للاختبار بس، مش مكالمات جماعية شغالة:
 *   - الملف ده مش مربوط بـ server.js ولا بأي واجهة، ومفيش زر ولا عميل
 *     بيستخدمه لحد دلوقتي. ممنوع ادعاء إن المكالمات الجماعية شغالة.
 *   - عشان تشتغل فعلًا لسه لازم:
 *     1) ربط في السيرفر: تحقق من عضوية المجموعة والحظر قبل الإنشاء
 *        والدعوة (المستدعي مسؤول عن ده — الوحدة دي بتثق في الـ ids
 *        اللي بتجيلها بعد ما المستدعي يتحقق من الهوية والعضوية والحظر)،
 *        وتوصيل كل إشارة لصاحبها بس (deliverTo) وإشعارات الدعوة/القبول/
 *        المغادرة لباقي المشاركين.
 *     2) عميل أندرويد: PeerConnection منفصلة لكل مشارك آخر (mesh)،
 *        إدارة offer/answer/ice/reoffer/reanswer لكل نظير لوحده،
 *        تراكات صوت/فيديو لكل اتصال، وواجهة شبكة مشاركين.
 *     3) شبكة TURN متوثقة فعليًا (turnVerified) عشان المكالمات تعدي
 *        بين شبكات مختلفة، وتجربة حقيقية على كذا موبايل (واي فاي +
 *        بيانات موبايل، خلفية، قطع وعودة) قبل أي نشر.
 *
 * التصميم:
 *   - منطق نقي في الذاكرة بس: إعادة تشغيل السيرفر بتضيّع الغرف،
 *     ونسخة سيرفر واحدة بس (مفيش مشاركة بين نسخ).
 *   - mesh يعني كل مشارك بيبعت نسخة من صوته/فيديوه لكل مشارك تاني،
 *     فالحد الصغير مقصود: فيديو 4، صوت 8. أكبر من كده محتاج SFU.
 *   - الـ SDP ومرشحات ICE ما بتتخزنش في الغرفة أبدًا: الإشارة بتترجع
 *     للمستدعي في ظرف موجه للمستلم بس، والحالة العامة مفيهاش SDP.
 *   - الساعة ومولّد الـ ids قابلين للحقن عشان الاختبارات تبقى حتمية.
 */
const crypto = require('crypto');

const LIMITS = Object.freeze({
  videoCapacity: 4,          // أقصى مشاركين منضمين في مكالمة فيديو
  audioCapacity: 8,          // أقصى مشاركين منضمين في مكالمة صوت
  maxRinging: 32,            // أقصى مدعوين بيرنّوا في نفس الوقت
  maxInviteBatch: 32,        // أقصى دعوات في طلب واحد
  maxSdpBytes: 65536,        // أقصى حجم SDP (offer/answer/...)
  maxIceBytes: 4096,         // أقصى حجم مرشح ICE واحد
  maxIceCandidateChars: 2048,
  defaultRingTimeoutMs: 45000,
  defaultMaxSignalsPerWindow: 240,  // لكل مرسل في الغرفة
  defaultSignalWindowMs: 60000,
  defaultMaxRoomAgeMs: 6 * 60 * 60 * 1000,
  defaultMaxRooms: 5000,
  maxIdChars: 128,
});

const SIGNAL_TYPES = Object.freeze(['offer', 'answer', 'ice', 'reoffer', 'reanswer']);
// نوع وصف الجلسة المتوقع داخل payload كل إشارة SDP
const SDP_KIND = { offer: 'offer', reoffer: 'offer', answer: 'answer', reanswer: 'answer' };

function clampInt(v, def, min, max) {
  const n = Number(v);
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, Math.floor(n)));
}

function validId(v) {
  return typeof v === 'string' && v.length >= 1
    && v.length <= LIMITS.maxIdChars && !/[\u0000-\u001f\u007f]/.test(v);
}

function fail(error, extra) { return Object.assign({ ok: false, error }, extra || {}); }

function createGroupCalls(options) {
  const opts = options || {};
  const now = typeof opts.now === 'function' ? opts.now : () => Date.now();
  const idgen = typeof opts.idgen === 'function' ? opts.idgen : () => crypto.randomUUID();
  const ringTimeoutMs = clampInt(opts.ringTimeoutMs, LIMITS.defaultRingTimeoutMs, 100, 300000);
  const maxSignalsPerWindow = clampInt(opts.maxSignalsPerWindow,
    LIMITS.defaultMaxSignalsPerWindow, 1, 100000);
  const signalWindowMs = clampInt(opts.signalWindowMs, LIMITS.defaultSignalWindowMs, 100, 3600000);
  const maxRoomAgeMs = clampInt(opts.maxRoomAgeMs, LIMITS.defaultMaxRoomAgeMs, 1000, 7 * 24 * 3600000);
  const maxRooms = clampInt(opts.maxRooms, LIMITS.defaultMaxRooms, 1, 100000);

  const rooms = new Map();       // roomId -> room
  const roomByGroup = new Map(); // groupId -> roomId (غرفة نشطة واحدة لكل مجموعة)
  const joinedRoomOf = new Map();// userId -> roomId (مكالمة منضم ليها واحدة بس)

  // room = { id, groupId, kind, capacity, creatorId, createdAt, seq,
  //          members: Map userId -> { userId, state, joinedAt, ringExpiresAt },
  //          signalLog: Map senderId -> [timestamps] }
  // state: 'joined' | 'ringing' | 'rejected' | 'left' | 'expired'

  function joinedMembers(room) {
    return [...room.members.values()].filter(m => m.state === 'joined');
  }
  function ringingMembers(room) {
    return [...room.members.values()].filter(m => m.state === 'ringing');
  }

  function deleteRoom(room) {
    rooms.delete(room.id);
    if (roomByGroup.get(room.groupId) === room.id) roomByGroup.delete(room.groupId);
    for (const m of room.members.values()) {
      if (m.state === 'joined' && joinedRoomOf.get(m.userId) === room.id) {
        joinedRoomOf.delete(m.userId);
      }
    }
  }

  // انتهاء رنين + تنظيف غرفة فاضية/قديمة. بترجع أحداث للتنبيه،
  // و ended=true لو الغرفة اتشالت.
  function prune(room, t, events) {
    for (const m of room.members.values()) {
      if (m.state === 'ringing' && m.ringExpiresAt <= t) {
        m.state = 'expired';
        m.ringExpiresAt = null;
        if (events) events.expiredInvites.push({ roomId: room.id, userId: m.userId });
      }
    }
    if (joinedMembers(room).length === 0 || t - room.createdAt >= maxRoomAgeMs) {
      deleteRoom(room);
      if (events) events.endedRooms.push(room.id);
      return true;
    }
    return false;
  }

  function getRoom(roomId, t) {
    if (!validId(roomId)) return null;
    const room = rooms.get(roomId);
    if (!room) return null;
    if (prune(room, t)) return null;
    return room;
  }

  // الغرفة اللي المستخدم منضم ليها فعلًا دلوقتي (مع تنظيف كسول)
  function activeJoinedRoom(userId, t) {
    const roomId = joinedRoomOf.get(userId);
    if (!roomId) return null;
    const room = getRoom(roomId, t);
    if (!room) { joinedRoomOf.delete(userId); return null; }
    const m = room.members.get(userId);
    if (!m || m.state !== 'joined') { joinedRoomOf.delete(userId); return null; }
    return room;
  }

  // حالة عامة: مفيهاش SDP أبدًا. اللي مش مشارك/مدعو يشوف أعداد بس،
  // من غير قائمة أسماء.
  function publicState(room, viewerId) {
    const joined = joinedMembers(room);
    const ringing = ringingMembers(room);
    const viewer = validId(viewerId) ? room.members.get(viewerId) : null;
    const base = {
      roomId: room.id,
      groupId: room.groupId,
      kind: room.kind,
      capacity: room.capacity,
      createdAt: room.createdAt,
      joinedCount: joined.length,
      ringingCount: ringing.length,
      full: joined.length >= room.capacity,
    };
    if (!viewer || (viewer.state !== 'joined' && viewer.state !== 'ringing')) {
      return Object.assign(base, { viewerState: viewer ? viewer.state : null });
    }
    return Object.assign(base, {
      creatorId: room.creatorId,
      viewerState: viewer.state,
      participants: joined.map(m => ({
        userId: m.userId, state: 'joined', joinedAt: m.joinedAt,
      })).concat(ringing.map(m => ({
        userId: m.userId, state: 'ringing', ringExpiresAt: m.ringExpiresAt,
      }))),
    });
  }

  function validateInviteeList(inviteeIds) {
    if (inviteeIds === undefined || inviteeIds === null) return [];
    if (!Array.isArray(inviteeIds)) return null;
    if (inviteeIds.length > LIMITS.maxInviteBatch) return null;
    return inviteeIds;
  }

  // دعوة داخلية: بترجع { invited:[ids], skipped:[{userId, reason}] }
  function addInvites(room, inviteeIds, t) {
    const invited = [], skipped = [];
    const seen = new Set();
    for (const userId of inviteeIds) {
      if (!validId(userId)) { skipped.push({ userId: String(userId), reason: 'invalid-id' }); continue; }
      if (seen.has(userId)) { skipped.push({ userId, reason: 'duplicate' }); continue; }
      seen.add(userId);
      const existing = room.members.get(userId);
      if (existing && existing.state === 'joined') {
        skipped.push({ userId, reason: 'already-joined' }); continue;
      }
      if (existing && existing.state === 'ringing') {
        skipped.push({ userId, reason: 'already-ringing' }); continue;
      }
      if (ringingMembers(room).length >= LIMITS.maxRinging) {
        skipped.push({ userId, reason: 'too-many-ringing' }); continue;
      }
      // رفض/غادر/انتهى رنينه قبل كده: إعادة دعوة مسموحة وبتتصفر حالته
      room.members.set(userId, {
        userId, state: 'ringing', joinedAt: null, ringExpiresAt: t + ringTimeoutMs,
      });
      invited.push(userId);
    }
    return { invited, skipped };
  }

  // إنشاء غرفة من مجموعة. المستدعي اتحقق خلاص من عضوية المجموعة والحظر.
  function createRoom(input) {
    const { groupId, creatorId } = input || {};
    let { kind } = input || {};
    if (kind === 'voice') kind = 'audio';
    if (!validId(groupId) || !validId(creatorId)) return fail('invalid-id');
    if (kind !== 'video' && kind !== 'audio') return fail('invalid-kind');
    const inviteeIds = validateInviteeList(input.inviteeIds);
    if (inviteeIds === null) return fail('invite-batch-too-large');

    const t = now();
    const existingId = roomByGroup.get(groupId);
    if (existingId) {
      const existing = getRoom(existingId, t);
      if (existing) {
        return fail('room-exists', { room: publicState(existing, creatorId) });
      }
    }
    if (activeJoinedRoom(creatorId, t)) return fail('already-in-call');
    if (rooms.size >= maxRooms) return fail('too-many-rooms');

    const room = {
      id: String(idgen()),
      groupId,
      kind,
      capacity: kind === 'video' ? LIMITS.videoCapacity : LIMITS.audioCapacity,
      creatorId,
      createdAt: t,
      seq: 0,
      members: new Map(),
      signalLog: new Map(),
    };
    if (!validId(room.id) || rooms.has(room.id)) return fail('invalid-room-id');
    room.members.set(creatorId, {
      userId: creatorId, state: 'joined', joinedAt: t, ringExpiresAt: null,
    });
    rooms.set(room.id, room);
    roomByGroup.set(groupId, room.id);
    joinedRoomOf.set(creatorId, room.id);

    const { invited, skipped } = addInvites(room,
      inviteeIds.filter(id => id !== creatorId), t);
    return {
      ok: true,
      room: publicState(room, creatorId),
      invites: invited,   // المستدعي يبعت إشعار رنين لدول بس
      skipped,
    };
  }

  // دعوة أعضاء إضافيين: المنضم بس يقدر يدعو (المستدعي يتحقق من
  // عضوية المجموعة والحظر لكل مدعو قبل ما ينادي).
  function invite(roomId, byId, inviteeIds) {
    if (!validId(byId)) return fail('invalid-id');
    const list = validateInviteeList(inviteeIds);
    if (list === null) return fail('invite-batch-too-large');
    const t = now();
    const room = getRoom(roomId, t);
    if (!room) return fail('room-not-found');
    const by = room.members.get(byId);
    if (!by || by.state !== 'joined') return fail('not-joined');
    const { invited, skipped } = addInvites(room, list, t);
    return { ok: true, invited, skipped, room: publicState(room, byId) };
  }

  // قبول دعوة: المنضم الجديد هو اللي يبدأ offer لكل الموجودين
  // (shouldOfferTo) عشان ما يحصلش glare من الطرفين.
  function accept(roomId, userId) {
    if (!validId(userId)) return fail('invalid-id');
    const t = now();
    const room = getRoom(roomId, t);
    if (!room) return fail('room-not-found');
    const m = room.members.get(userId);
    if (!m) return fail('not-invited');
    if (m.state === 'joined') return fail('already-joined');
    if (m.state === 'expired') return fail('invite-expired');
    if (m.state !== 'ringing') return fail('invite-not-active');
    if (activeJoinedRoom(userId, t)) return fail('already-in-call');
    if (joinedMembers(room).length >= room.capacity) {
      // يفضل بيرنّ لحد انتهاء الرنين؛ لو فضي مكان يقدر يقبل
      return fail('room-full', { room: publicState(room, userId) });
    }
    const peers = joinedMembers(room).map(x => x.userId);
    m.state = 'joined';
    m.joinedAt = t;
    m.ringExpiresAt = null;
    joinedRoomOf.set(userId, room.id);
    return {
      ok: true,
      room: publicState(room, userId),
      peers,
      shouldOfferTo: peers.slice(),
    };
  }

  function reject(roomId, userId) {
    if (!validId(userId)) return fail('invalid-id');
    const t = now();
    const room = getRoom(roomId, t);
    if (!room) return fail('room-not-found');
    const m = room.members.get(userId);
    if (!m) return fail('not-invited');
    if (m.state === 'expired') return fail('invite-expired');
    if (m.state !== 'ringing') return fail('invite-not-active');
    m.state = 'rejected';
    m.ringExpiresAt = null;
    return { ok: true, room: publicState(room, userId) };
  }

  // مغادرة: المنضم يخرج، والمدعو اللي بيرنّ مغادرته = رفض.
  // لو مفيش منضمين فاضلين الغرفة بتتقفل وتتنضف فورًا.
  function leave(roomId, userId) {
    if (!validId(userId)) return fail('invalid-id');
    const t = now();
    const room = getRoom(roomId, t);
    if (!room) return fail('room-not-found');
    const m = room.members.get(userId);
    if (!m || (m.state !== 'joined' && m.state !== 'ringing')) {
      return fail('not-in-room');
    }
    const wasJoined = m.state === 'joined';
    m.state = wasJoined ? 'left' : 'rejected';
    m.ringExpiresAt = null;
    if (wasJoined && joinedRoomOf.get(userId) === room.id) joinedRoomOf.delete(userId);
    room.signalLog.delete(userId);
    const remaining = joinedMembers(room).map(x => x.userId);
    if (remaining.length === 0) {
      deleteRoom(room);
      return { ok: true, roomEnded: true, remainingJoined: [] };
    }
    return {
      ok: true,
      roomEnded: false,
      remainingJoined: remaining, // المستدعي يبلّغ دول بالمغادرة
      room: publicState(room, userId),
    };
  }

  function validateSdpPayload(type, payload) {
    const sdp = typeof payload === 'string' ? payload
      : (payload && typeof payload === 'object' ? payload.sdp : null);
    if (typeof sdp !== 'string' || sdp.length === 0) return { error: 'invalid-signal' };
    if (payload && typeof payload === 'object' && payload.type !== undefined
        && payload.type !== SDP_KIND[type]) {
      return { error: 'invalid-signal' };
    }
    if (Buffer.byteLength(sdp, 'utf8') > LIMITS.maxSdpBytes) {
      return { error: 'signal-too-large' };
    }
    return { payload: { type: SDP_KIND[type], sdp } };
  }

  function validateIcePayload(payload) {
    if (payload === null) return { payload: null }; // نهاية المرشحات
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return { error: 'invalid-signal' };
    }
    const { candidate, sdpMid, sdpMLineIndex, usernameFragment } = payload;
    if (typeof candidate !== 'string'
        || candidate.length > LIMITS.maxIceCandidateChars) {
      return { error: 'invalid-signal' };
    }
    if (sdpMid !== undefined && sdpMid !== null
        && (typeof sdpMid !== 'string' || sdpMid.length > 64)) {
      return { error: 'invalid-signal' };
    }
    if (sdpMLineIndex !== undefined && sdpMLineIndex !== null
        && (!Number.isInteger(sdpMLineIndex) || sdpMLineIndex < 0 || sdpMLineIndex > 64)) {
      return { error: 'invalid-signal' };
    }
    if (usernameFragment !== undefined && usernameFragment !== null
        && (typeof usernameFragment !== 'string' || usernameFragment.length > 256)) {
      return { error: 'invalid-signal' };
    }
    // قائمة بيضاء بس: أي حقول زيادة ما بتعديش ولا بتتخزن
    const clean = { candidate };
    if (sdpMid !== undefined) clean.sdpMid = sdpMid;
    if (sdpMLineIndex !== undefined) clean.sdpMLineIndex = sdpMLineIndex;
    if (usernameFragment !== undefined) clean.usernameFragment = usernameFragment;
    if (Buffer.byteLength(JSON.stringify(clean), 'utf8') > LIMITS.maxIceBytes) {
      return { error: 'signal-too-large' };
    }
    return { payload: clean };
  }

  // إشارة موجهة من مشارك منضم لمشارك منضم تاني. ما بتتخزنش؛
  // المستدعي يوصل الظرف لـ deliverTo بس، مش بث للغرفة كلها.
  function signal(roomId, fromId, toId, type, payload) {
    if (!validId(fromId) || !validId(toId)) return fail('invalid-id');
    if (!SIGNAL_TYPES.includes(type)) return fail('invalid-signal-type');
    if (fromId === toId) return fail('signal-to-self');
    const t = now();
    const room = getRoom(roomId, t);
    if (!room) return fail('room-not-found');
    const from = room.members.get(fromId);
    const to = room.members.get(toId);
    if (!from || from.state !== 'joined') return fail('not-joined');
    if (!to || to.state !== 'joined') return fail('peer-not-joined');

    const checked = type === 'ice'
      ? validateIcePayload(payload) : validateSdpPayload(type, payload);
    if (checked.error) return fail(checked.error);

    // حد عدد: نافذة منزلقة لكل مرسل
    let log = room.signalLog.get(fromId);
    if (!log) { log = []; room.signalLog.set(fromId, log); }
    while (log.length && log[0] <= t - signalWindowMs) log.shift();
    if (log.length >= maxSignalsPerWindow) return fail('signal-rate-limit');
    log.push(t);

    room.seq += 1;
    return {
      ok: true,
      deliverTo: toId,
      message: {
        kind: 'group-signal',
        roomId: room.id,
        from: fromId,
        to: toId,
        type,
        payload: checked.payload,
        seq: room.seq,
        at: t,
      },
    };
  }

  function state(roomId, viewerId) {
    const room = getRoom(roomId, now());
    if (!room) return fail('room-not-found');
    return { ok: true, room: publicState(room, viewerId) };
  }

  // تنظيف دوري (المستدعي يناديه بمؤقّت): انتهاء رنين + غرف فاضية/قديمة.
  // بيرجع أحداث عشان المستدعي يبلّغ المعنيين.
  function sweep() {
    const t = now();
    const events = { expiredInvites: [], endedRooms: [] };
    for (const room of [...rooms.values()]) prune(room, t, events);
    return events;
  }

  // أعداد بس من غير أي ids — آمنة لأي حالة عامة/صحية
  function stats() {
    let joined = 0, ringing = 0;
    for (const room of rooms.values()) {
      joined += joinedMembers(room).length;
      ringing += ringingMembers(room).length;
    }
    return { rooms: rooms.size, joinedParticipants: joined, ringingInvitees: ringing };
  }

  return { createRoom, invite, accept, reject, leave, signal, state, sweep, stats };
}

module.exports = { createGroupCalls, LIMITS, SIGNAL_TYPES };
