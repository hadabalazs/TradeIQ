// Course editions.
//
// When a course is substantially revised it gets a new `edition` (e.g.
// "2026-12"). A learner's pass is recorded against the edition they sat, so:
//
//   - a pass of an earlier edition stays a pass — the learner keeps their
//     certificate, and can still generate it, after the course is updated;
//   - they can sit the new final assessment and earn a separate certificate for
//     the new edition, without overwriting the old one.
//
// Progress shape, per course:
//   editions: { [editionKey]: { passed: true, score: 85, passed_at: ISO } }
//
// Passes recorded before editions existed only set `certified` and
// `final_assessment_score`. Those are read as a pass of ORIGINAL_EDITION. The
// rule is unambiguous because every pass since this change also writes
// `editions`: `certified` with no `editions` object can only be an older pass.
// The server (issue_certificate, migration 011) applies the same rule.

export const ORIGINAL_EDITION = 'original';

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

// The edition a learner sits today.
export function currentEdition(course) {
  return course?.edition || ORIGINAL_EDITION;
}

// "2026-12" -> "December 2026 edition". Anything else is shown as written.
export function editionLabel(edition) {
  if (!edition || edition === ORIGINAL_EDITION) return 'Original edition';
  const m = /^(\d{4})-(\d{2})$/.exec(edition);
  if (m && Number(m[2]) >= 1 && Number(m[2]) <= 12) return `${MONTHS[Number(m[2]) - 1]} ${m[1]} edition`;
  return `${edition} edition`;
}

// The learner's passes for one course, with a pre-editions pass filled in as
// ORIGINAL_EDITION. Never mutates its argument.
export function courseEditions(courseProg) {
  const cp = courseProg || {};
  if (cp.editions && typeof cp.editions === 'object') return cp.editions;
  if (cp.certified) {
    return { [ORIGINAL_EDITION]: { passed: true, score: cp.final_assessment_score || 0 } };
  }
  return {};
}

export function passedEditions(courseProg) {
  return Object.entries(courseEditions(courseProg))
    .filter(([, e]) => e?.passed)
    .map(([key]) => key);
}

export function hasPassedEdition(courseProg, edition) {
  return !!courseEditions(courseProg)[edition]?.passed;
}

export function editionScore(courseProg, edition) {
  return courseEditions(courseProg)[edition]?.score || 0;
}

// The date a certificate for this edition was earned, for printing on it.
// The server's issue date wins, since it is what the verification page shows;
// then the local pass time; then `fallback` (a preview, or a pass recorded
// before pass times were kept). Returns a Date, or null when there is nothing
// to go on and no fallback.
export function certificateDate({ issuedAt, courseProg, edition, fallback = null } = {}) {
  const passedAt = edition ? courseEditions(courseProg)[edition]?.passed_at : undefined;
  for (const value of [issuedAt, passedAt]) {
    if (!value) continue;
    const d = new Date(value);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return fallback ? new Date(fallback) : null;
}

// Which certificate to show by default: the current edition's if passed,
// otherwise the most recent earlier one. null when nothing has been passed.
export function defaultCertificateEdition(course, courseProg) {
  const passed = passedEditions(courseProg);
  if (passed.length === 0) return null;
  const current = currentEdition(course);
  if (passed.includes(current)) return current;
  return latestEdition(passed);
}

// ORIGINAL_EDITION sorts first; dated editions ("YYYY-MM") sort by date.
export function latestEdition(keys) {
  return [...keys].sort((a, b) => {
    if (a === b) return 0;
    if (a === ORIGINAL_EDITION) return -1;
    if (b === ORIGINAL_EDITION) return 1;
    return a < b ? -1 : 1;
  }).pop() || null;
}

// The course has been updated since the learner passed: they hold an earlier
// edition's certificate but not the current one.
export function hasNewerEditionToTake(course, courseProg) {
  if (!course?.edition) return false;
  const passed = passedEditions(courseProg);
  return passed.length > 0 && !passed.includes(course.edition);
}

// Record a final-assessment result. Returns the new `editions` object.
export function recordEditionResult(courseProg, edition, pct, passed, now = new Date().toISOString()) {
  const editions = { ...courseEditions(courseProg) };
  const prev = editions[edition];
  if (passed || prev) {
    editions[edition] = {
      ...(prev || {}),
      passed: !!(passed || prev?.passed),
      score: Math.max(pct, prev?.score || 0),
      passed_at: prev?.passed_at || (passed ? now : undefined),
    };
    if (!editions[edition].passed_at) delete editions[edition].passed_at;
  }
  return editions;
}

// Merge two sides' editions for mergeProgress: union, best score, earliest pass.
export function mergeEditions(a, b) {
  const ea = courseEditions(a);
  const eb = courseEditions(b);
  const keys = new Set([...Object.keys(ea), ...Object.keys(eb)]);
  if (keys.size === 0) return undefined;
  const out = {};
  for (const k of keys) {
    const x = ea[k];
    const y = eb[k];
    if (!x || !y) { out[k] = { ...(x || y) }; continue; }
    const stamps = [x.passed_at, y.passed_at].filter(Boolean).sort();
    out[k] = {
      ...x,
      ...y,
      passed: !!(x.passed || y.passed),
      score: Math.max(x.score || 0, y.score || 0),
    };
    if (stamps[0]) out[k].passed_at = stamps[0];
  }
  return out;
}
