import { describe, it, expect } from 'vitest';
import {
  ORIGINAL_EDITION,
  courseEditions,
  passedEditions,
  defaultCertificateEdition,
  hasNewerEditionToTake,
  recordEditionResult,
  editionLabel,
  certificateDate,
} from './editions';
import { mergeCourse } from './mergeProgress';

const course = { id: 'c', edition: '2026-12' };
const legacy = { certified: true, final_assessment_score: 82 };

describe('course editions', () => {
  it('reads a pass from before editions as the original edition', () => {
    expect(courseEditions(legacy)).toEqual({ [ORIGINAL_EDITION]: { passed: true, score: 82 } });
    expect(passedEditions({})).toEqual([]);
  });

  it('keeps an earlier pass and offers the new edition', () => {
    expect(hasNewerEditionToTake(course, legacy)).toBe(true);
    expect(defaultCertificateEdition(course, legacy)).toBe(ORIGINAL_EDITION);
  });

  it('a failed retake leaves the earlier certificate in place', () => {
    const editions = recordEditionResult(legacy, '2026-12', 40, false);
    expect(editions).toEqual({ [ORIGINAL_EDITION]: { passed: true, score: 82 } });
  });

  it('passing the new edition adds a second certificate, not a replacement', () => {
    const editions = recordEditionResult(legacy, '2026-12', 90, true, '2026-12-17T00:00:00Z');
    const cp = { ...legacy, editions };
    expect(passedEditions(cp).sort()).toEqual(['2026-12', ORIGINAL_EDITION]);
    expect(defaultCertificateEdition(course, cp)).toBe('2026-12');
    expect(hasNewerEditionToTake(course, cp)).toBe(false);
  });

  it('someone who only passed the new edition gets no original-edition certificate', () => {
    const cp = { certified: true, editions: recordEditionResult({}, '2026-12', 75, true) };
    expect(passedEditions(cp)).toEqual(['2026-12']);
  });

  it('merging a pre-editions device with a new pass keeps both', () => {
    const fresh = { certified: true, final_assessment_score: 90, editions: { '2026-12': { passed: true, score: 90 } } };
    const merged = mergeCourse(legacy, fresh);
    expect(Object.keys(merged.editions).sort()).toEqual(['2026-12', ORIGINAL_EDITION]);
    expect(merged.editions[ORIGINAL_EDITION].score).toBe(82);
  });

  it('merge keeps the best score and the earliest pass date', () => {
    const a = { editions: { '2026-12': { passed: true, score: 80, passed_at: '2026-12-20' } } };
    const b = { editions: { '2026-12': { passed: true, score: 95, passed_at: '2026-12-18' } } };
    expect(mergeCourse(a, b).editions['2026-12']).toEqual({ passed: true, score: 95, passed_at: '2026-12-18' });
    expect(mergeCourse({}, {}).editions).toBeUndefined();
  });

  it('labels editions', () => {
    expect(editionLabel('2026-12')).toBe('December 2026 edition');
    expect(editionLabel(ORIGINAL_EDITION)).toBe('Original edition');
  });
});

describe('certificateDate', () => {
  const prog = { editions: { '2026-12': { passed: true, score: 90, passed_at: '2026-12-01T10:00:00.000Z' } } };
  const today = new Date('2026-12-18T09:00:00.000Z');

  it('prints the server issue date over anything else', () => {
    const d = certificateDate({ issuedAt: '2026-08-18T12:00:00.000Z', courseProg: prog, edition: '2026-12', fallback: today });
    expect(d.toISOString()).toBe('2026-08-18T12:00:00.000Z');
  });

  it('falls back to the local pass time before the record is loaded', () => {
    const d = certificateDate({ courseProg: prog, edition: '2026-12', fallback: today });
    expect(d.toISOString()).toBe('2026-12-01T10:00:00.000Z');
  });

  it('uses the fallback only when no date is known, and ignores bad values', () => {
    expect(certificateDate({ issuedAt: 'not a date', courseProg: legacy, edition: ORIGINAL_EDITION, fallback: today }).toISOString())
      .toBe(today.toISOString());
    expect(certificateDate({ courseProg: legacy, edition: ORIGINAL_EDITION })).toBeNull();
  });
});
