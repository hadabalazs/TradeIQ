import { describe, it, expect } from 'vitest';
import {
  mergeProgress,
  mergeNotes,
  mergeCustomCourses,
  mergeXp,
  NOTE_TOMBSTONES,
} from '@/lib/mergeProgress';

const note = (id, text, created_date = '2026-01-01T00:00:00.000Z') => ({ id, text, created_date });

describe('mergeNotes', () => {
  it('keeps notes added on both devices to the same lesson', () => {
    const a = { 'ifrs::m1t1': [note('n1', 'from A')] };
    const b = { 'ifrs::m1t1': [note('n2', 'from B', '2026-01-02T00:00:00.000Z')] };
    expect(mergeNotes(a, b)['ifrs::m1t1'].map((n) => n.id)).toEqual(['n1', 'n2']);
  });

  it('does not resurrect a note deleted on one device', () => {
    const a = { 'ifrs::m1t1': [note('n1', 'x'), note('n2', 'y')] };
    const b = { 'ifrs::m1t1': [note('n2', 'y')], [NOTE_TOMBSTONES]: { n1: '2026-02-01T00:00:00.000Z' } };
    const merged = mergeNotes(a, b);
    expect(merged['ifrs::m1t1'].map((n) => n.id)).toEqual(['n2']);
    expect(merged[NOTE_TOMBSTONES]).toEqual({ n1: '2026-02-01T00:00:00.000Z' });
    // And it stays deleted when merged again in the other order.
    expect(mergeNotes(merged, a)['ifrs::m1t1'].map((n) => n.id)).toEqual(['n2']);
  });

  it('drops a lesson key once every note on it is deleted', () => {
    const a = { m1t1: [note('n1', 'x')] };
    const b = { [NOTE_TOMBSTONES]: { n1: '2026-02-01T00:00:00.000Z' } };
    expect(mergeNotes(a, b).m1t1).toBeUndefined();
  });

  it('still handles legacy plain-string notes', () => {
    expect(mergeNotes({ t: 'short' }, { t: 'much longer' }).t).toBe('much longer');
  });
});

describe('mergeXp', () => {
  it('adds XP earned on two devices from a shared total', () => {
    // Both devices synced at 100 (pre-ledger), then A earned 50 and B earned 30.
    const a = { total_xp: 150, xp_ledger: { A: 50 } };
    const b = { total_xp: 130, xp_ledger: { B: 30 } };
    expect(mergeXp(a, b)).toEqual({ total_xp: 180, xp_ledger: { A: 50, B: 30 } });
  });

  it('is idempotent once both sides have the merged ledger', () => {
    const merged = { total_xp: 180, xp_ledger: { A: 50, B: 30 } };
    expect(mergeXp(merged, { total_xp: 150, xp_ledger: { A: 50 } }).total_xp).toBe(180);
    expect(mergeXp(merged, merged).total_xp).toBe(180);
  });

  it('falls back to the larger total for data with no ledger', () => {
    expect(mergeXp({ total_xp: 40 }, { total_xp: 90 }).total_xp).toBe(90);
  });
});

describe('resets', () => {
  const progressed = {
    total_xp: 300,
    courses: { ifrs: { completed_topics: ['t1', 't2', 't3'], certified: true } },
  };

  it('a course reset survives merging with the pre-reset copy', () => {
    const reset = {
      total_xp: 300,
      courses: { ifrs: { completed_topics: [], certified: false, reset_at: '2026-03-01T00:00:00.000Z' } },
    };
    for (const merged of [mergeProgress(progressed, reset), mergeProgress(reset, progressed)]) {
      expect(merged.courses.ifrs.completed_topics).toEqual([]);
      expect(merged.courses.ifrs.certified).toBe(false);
      expect(merged.total_xp).toBe(300); // a course reset does not touch XP
    }
  });

  it('progress made after a course reset unions normally', () => {
    const stamp = '2026-03-01T00:00:00.000Z';
    const a = { courses: { ifrs: { completed_topics: ['t1'], reset_at: stamp } } };
    const b = { courses: { ifrs: { completed_topics: ['t2'], reset_at: stamp } } };
    expect(mergeProgress(a, b).courses.ifrs.completed_topics.sort()).toEqual(['t1', 't2']);
  });

  it('a full reset survives merging with the pre-reset copy', () => {
    const reset = { total_xp: 0, xp_ledger: {}, courses: {}, reset_at: '2026-03-01T00:00:00.000Z' };
    expect(mergeProgress(progressed, reset)).toBe(reset);
    expect(mergeProgress(reset, progressed)).toBe(reset);
  });

  it('the newer of two resets wins', () => {
    const r1 = { total_xp: 10, courses: {}, reset_at: '2026-03-01T00:00:00.000Z' };
    const r2 = { total_xp: 0, courses: {}, reset_at: '2026-04-01T00:00:00.000Z' };
    expect(mergeProgress(r1, r2)).toBe(r2);
    expect(mergeProgress(r2, r1)).toBe(r2);
  });
});

describe('mergeProgress unions', () => {
  it('unions completed topics and keeps the best quiz score', () => {
    const a = { courses: { ifrs: { completed_topics: ['t1'], quiz_scores: { t1: { percent: 60 } } } } };
    const b = { courses: { ifrs: { completed_topics: ['t2'], quiz_scores: { t1: { percent: 90 } } } } };
    const c = mergeProgress(a, b).courses.ifrs;
    expect(c.completed_topics.sort()).toEqual(['t1', 't2']);
    expect(c.quiz_scores.t1.percent).toBe(90);
  });
});

describe('mergeCustomCourses', () => {
  const rec = (id, course_id, created_date) => ({ id, course_id, created_date, is_published: true });
  const tomb = (course_id, deleted_at) => ({ id: `tomb_${course_id}`, course_id, _deleted: true, deleted_at });

  it('keeps one record per course, the newest download', () => {
    const merged = mergeCustomCourses(
      [rec('cc_1', 'uae', '2026-01-01T00:00:00.000Z')],
      [rec('cc_2', 'uae', '2026-02-01T00:00:00.000Z')],
    );
    expect(merged.map((c) => c.id)).toEqual(['cc_2']);
  });

  it('a removal beats an older download from another device', () => {
    const merged = mergeCustomCourses(
      [rec('cc_1', 'uae', '2026-01-01T00:00:00.000Z')],
      [tomb('uae', '2026-02-01T00:00:00.000Z')],
    );
    expect(merged).toEqual([tomb('uae', '2026-02-01T00:00:00.000Z')]);
  });

  it('a re-download beats an older removal', () => {
    const merged = mergeCustomCourses(
      [tomb('uae', '2026-02-01T00:00:00.000Z')],
      [rec('cc_3', 'uae', '2026-03-01T00:00:00.000Z')],
    );
    expect(merged.map((c) => c.id)).toEqual(['cc_3']);
  });
});
