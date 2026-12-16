// Conflict-free merge of two progress snapshots.
//
// WHY THIS EXISTS: the old sync was last-write-wins on a single timestamp, so a
// device with stale or empty data could overwrite good progress — which looked
// like "progress resets on deploy" (a deploy forces a reload, which re-runs
// sync). Merging instead of overwriting means progress can only ever GROW:
// completed topics, quiz bests, streaks, XP and SRS history survive no matter
// which device syncs when, or how often you redeploy.
//
// The rule for every field is "keep the better/union value", never "replace" —
// with three deliberate exceptions, because a pure union cannot express a
// learner REMOVING something:
//
//   1. Resets. A full reset stamps `reset_at` on the progress blob, a course
//      reset stamps it on that course. When the two sides disagree, the side
//      with the newer stamp wins outright for that scope; unioning would put the
//      wiped progress straight back on the next sync.
//   2. Deleted notes. Recorded as tombstones under NOTE_TOMBSTONES so a note
//      deleted on one device is not resurrected by another.
//   3. Removed course downloads. Recorded as tombstone records in the custom
//      course list, for the same reason.
//
// XP is not a max either: two devices that each earned XP from the same total
// must add up, not keep the larger. See mergeXp.

import { mergeEditions } from './editions';

// Reserved key inside the notes object: { [noteId]: deletedAtIso }.
export const NOTE_TOMBSTONES = '__deleted__';

function uniq(arr) {
  return Array.from(new Set(arr || []));
}

// ISO timestamps compare correctly as strings; a missing stamp sorts first.
function newer(x, y) {
  return String(x || '') > String(y || '');
}

// Assessment history entries are objects, so Set-based uniq won't collapse the
// same run recorded on two devices. Key on the timestamp instead.
function dedupeByDate(entries) {
  const byDate = new Map();
  for (const e of entries) {
    if (e?.date) byDate.set(e.date, e);
  }
  return [...byDate.values()].sort((x, y) => String(x.date).localeCompare(String(y.date))).slice(-20);
}

// Merge two per-course progress objects.
export function mergeCourse(a = {}, b = {}) {
  // A course reset on one device must not be undone by the other device's
  // pre-reset progress. The side that saw the newer reset is authoritative for
  // the whole course. (Progress made on the other device after the reset but
  // before it synced is lost — the price of a reset meaning anything at all.)
  if ((a.reset_at || b.reset_at) && a.reset_at !== b.reset_at) {
    return newer(a.reset_at, b.reset_at) ? { ...a } : { ...b };
  }

  const out = { ...a, ...b };
  out.completed_topics = uniq([...(a.completed_topics || []), ...(b.completed_topics || [])]);
  out.passed_first_time = uniq([...(a.passed_first_time || []), ...(b.passed_first_time || [])]);

  // Topics credited by a module quiz rather than by working the lesson. This is
  // the one field where union is WRONG: doing the lesson on either device
  // removes the topic from the set, and that removal must win over the other
  // device's stale membership. So keep it only where it is still unresolved on
  // both sides — i.e. intersect, restricted to topics neither side completed
  // outright. Otherwise a device that had tested out would keep resurrecting
  // the plain-circle marker after the lesson was genuinely finished.
  const viaQuizA = new Set(a.quiz_completed_topics || []);
  const viaQuizB = new Set(b.quiz_completed_topics || []);
  out.quiz_completed_topics = out.completed_topics.filter((id) => {
    const inA = viaQuizA.has(id);
    const inB = viaQuizB.has(id);
    const knownA = (a.completed_topics || []).includes(id);
    const knownB = (b.completed_topics || []).includes(id);
    // A side that never saw the topic at all can't vote on how it was earned.
    if (!knownA) return inB;
    if (!knownB) return inA;
    return inA && inB;
  });

  // quiz_scores: keep the highest percent per topic/quiz.
  const scores = {};
  for (const key of uniq([...Object.keys(a.quiz_scores || {}), ...Object.keys(b.quiz_scores || {})])) {
    const sa = a.quiz_scores?.[key];
    const sb = b.quiz_scores?.[key];
    scores[key] = !sa ? sb : !sb ? sa : (sb.percent > sa.percent ? sb : sa);
  }
  out.quiz_scores = scores;

  out.certified = !!(a.certified || b.certified);
  out.unlock_all = !!(a.unlock_all || b.unlock_all);
  // Enrolling on any device enrols you everywhere; keep the earliest date.
  out.enrolled = !!(a.enrolled || b.enrolled);
  out.enrolled_at =
    [a.enrolled_at, b.enrolled_at].filter(Boolean).sort()[0] || null;
  out.final_assessment_score = Math.max(a.final_assessment_score || 0, b.final_assessment_score || 0);
  // Passes per course edition. A side with no `editions` but `certified` is a
  // pass from before editions existed, and is merged in as the original
  // edition, so a pass of the new edition on one device cannot hide the older
  // certificate the learner earned on another.
  const editions = mergeEditions(a, b);
  if (editions) out.editions = editions;
  else delete out.editions;
  // knowledge_level / level_set: prefer whichever has been explicitly set.
  out.level_set = !!(a.level_set || b.level_set);
  out.knowledge_level = b.level_set ? b.knowledge_level : (a.level_set ? a.knowledge_level : (b.knowledge_level || a.knowledge_level || "beginner"));
  return out;
}

function ledgerSum(ledger) {
  return Object.values(ledger || {}).reduce((s, n) => s + (Number(n) || 0), 0);
}

// XP as a per-device grow-only counter.
//
// Taking max(total_xp) undercounts: from a shared 100, device A earning 50 and
// device B earning 30 must give 180, not 150. Each device records what it has
// earned in `xp_ledger[deviceId]` (only ever increasing); XP from before the
// ledger existed is the `base` — whatever part of a side's total its ledger
// does not explain. Merging takes the per-device max of the ledger, the larger
// base, and adds them up.
export function mergeXp(a, b) {
  const ledger = {};
  for (const id of uniq([...Object.keys(a.xp_ledger || {}), ...Object.keys(b.xp_ledger || {})])) {
    ledger[id] = Math.max(Number(a.xp_ledger?.[id]) || 0, Number(b.xp_ledger?.[id]) || 0);
  }
  const baseA = Math.max(0, (a.total_xp || 0) - ledgerSum(a.xp_ledger));
  const baseB = Math.max(0, (b.total_xp || 0) - ledgerSum(b.xp_ledger));
  return { total_xp: Math.max(baseA, baseB) + ledgerSum(ledger), xp_ledger: ledger };
}

// Merge two top-level progress blobs. Neither side is trusted as "newer" —
// we take the union / max of everything.
export function mergeProgress(a, b) {
  if (!a) return b || null;
  if (!b) return a;

  // A full reset wins outright over everything recorded before it.
  if ((a.reset_at || b.reset_at) && a.reset_at !== b.reset_at) {
    return newer(a.reset_at, b.reset_at) ? a : b;
  }

  const courses = {};
  for (const id of uniq([...Object.keys(a.courses || {}), ...Object.keys(b.courses || {})])) {
    courses[id] = mergeCourse(a.courses?.[id], b.courses?.[id]);
  }

  return {
    ...a,
    ...b,
    // identity: prefer a non-empty name; onboarding sticks once true.
    user_name: (b.user_name || a.user_name || ""),
    knowledge_level: b.knowledge_level || a.knowledge_level || "beginner",
    onboarded: !!(a.onboarded || b.onboarded),
    ...mergeXp(a, b),
    // counters: take the max so nothing regresses.
    streak_count: Math.max(a.streak_count || 0, b.streak_count || 0),
    best_streak: Math.max(a.best_streak || 0, b.best_streak || 0),
    // history: union of active/daily days; keep the latest markers.
    daily_history: uniq([...(a.daily_history || []), ...(b.daily_history || [])]).sort(),
    active_history: uniq([...(a.active_history || []), ...(b.active_history || [])]).sort(),
    // Keep whichever Knowledge Check is more recent — unlike counters these are
    // a snapshot, so merging two of them would produce a result that never
    // happened.
    last_assessment: [a.last_assessment, b.last_assessment]
      .filter(Boolean)
      .sort((x, y) => String(x.date).localeCompare(String(y.date)))
      .pop() || null,
    assessment_history: dedupeByDate([
      ...(a.assessment_history || []),
      ...(b.assessment_history || []),
    ]),
    last_daily_date: [a.last_daily_date, b.last_daily_date].filter(Boolean).sort().pop() || null,
    last_active_date: [a.last_active_date, b.last_active_date].filter(Boolean).sort().pop() || null,
    shield_used_week: [a.shield_used_week, b.shield_used_week].filter(Boolean).sort().pop() || undefined,
    srs_data: { ...(a.srs_data || {}), ...(b.srs_data || {}) },
    courses,
  };
}

// Merge two SRS card stores. Each card is keyed by a stable question hash;
// keep whichever card was reviewed most recently (that's the authoritative
// scheduling state), and union the successDays.
export function mergeSrsCards(a, b) {
  if (!a) return b || {};
  if (!b) return a;
  const out = { ...a };
  for (const [id, cardB] of Object.entries(b)) {
    const cardA = a[id];
    if (!cardA) { out[id] = cardB; continue; }
    const tA = cardA.last_review ? new Date(cardA.last_review).getTime() : 0;
    const tB = cardB.last_review ? new Date(cardB.last_review).getTime() : 0;
    const base = tB >= tA ? cardB : cardA;
    out[id] = {
      ...base,
      successDays: uniq([...(cardA.successDays || []), ...(cardB.successDays || [])]).sort().slice(-10),
    };
  }
  return out;
}

// Merge downloaded (custom) course records.
//
// Records are keyed by course_id, not by their random local id: re-downloading
// a course replaces its record with a new id, so keying on id made every
// device's old copy survive alongside the new one. Per course the most recent
// record wins — a download (created_date) or a removal tombstone (deleted_at).
// Tombstones are kept in the list so the removal reaches every device; on a tie
// the live record wins.
function courseRecordTime(c) {
  return String(c?._deleted ? c.deleted_at : c?.created_date || '');
}

export function mergeCustomCourses(a, b) {
  if (!a) return b || null;
  if (!b) return a;
  const byKey = new Map();
  for (const c of [...(Array.isArray(a) ? a : []), ...(Array.isArray(b) ? b : [])]) {
    if (!c || !(c.course_id || c.id)) continue;
    const key = c.course_id || c.id;
    const prev = byKey.get(key);
    if (!prev) { byKey.set(key, c); continue; }
    const tPrev = courseRecordTime(prev);
    const tNext = courseRecordTime(c);
    if (tNext > tPrev || (tNext === tPrev && prev._deleted && !c._deleted)) byKey.set(key, c);
  }
  return [...byKey.values()];
}

// Merge lesson notes: { [lessonKey]: Note[] } plus the tombstone map.
//
// Notes on the same lesson from two devices are a union by note id — the old
// "keep the longer value" rule compared String(array) lengths and silently
// dropped one device's notes. Deleted ids are unioned too and filtered out, so
// a deletion is not undone by a device that still has the note.
export function mergeNotes(a, b) {
  if (!a) return b || null;
  if (!b) return a;

  const tombstones = { ...(a[NOTE_TOMBSTONES] || {}), ...(b[NOTE_TOMBSTONES] || {}) };
  const out = {};
  for (const key of uniq([...Object.keys(a), ...Object.keys(b)])) {
    if (key === NOTE_TOMBSTONES) continue;
    const va = a[key];
    const vb = b[key];
    if (Array.isArray(va) || Array.isArray(vb)) {
      const byId = new Map();
      for (const n of [...(Array.isArray(va) ? va : []), ...(Array.isArray(vb) ? vb : [])]) {
        if (n?.id && !tombstones[n.id]) byId.set(n.id, n);
      }
      const notes = [...byId.values()].sort((x, y) =>
        String(x.created_date || '').localeCompare(String(y.created_date || '')));
      if (notes.length) out[key] = notes;
    } else {
      // Legacy plain-string note: no ids to union on, keep the longer one.
      const pick = va == null ? vb : vb == null ? va : (String(vb).length >= String(va).length ? vb : va);
      if (pick != null) out[key] = pick;
    }
  }
  if (Object.keys(tombstones).length) out[NOTE_TOMBSTONES] = tombstones;
  return out;
}

// Merge every synced column at once.
export function mergeSnapshots(cloud, local) {
  return {
    progress: mergeProgress(cloud?.progress || null, local?.progress || null),
    srs_cards: mergeSrsCards(cloud?.srs_cards || {}, local?.srs_cards || {}),
    notes: mergeNotes(cloud?.notes || null, local?.notes || null),
    custom_courses: mergeCustomCourses(cloud?.custom_courses || null, local?.custom_courses || null),
  };
}
