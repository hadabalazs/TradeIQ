import { describe, it, expect, afterEach, vi } from 'vitest';

vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }));
vi.mock('@/lib/questionIdAliases', () => ({
  QUESTION_ID_ALIASES: { qReworded: 'qOriginal', qTwice: 'qReworded', qLoopA: 'qLoopB', qLoopB: 'qLoopA' },
}));

const { indexOverrides, setOverrideIndex, remapQuestionId } = await import('@/lib/questionOverrides');
const { questionId } = await import('@/lib/questionId');

const original = { q: 'What does FOB mean?', options: ['Free on board', 'Freight on bill'], answer: 0 };
const corrected = { q: 'What does FOB stand for?', options: ['Free on board', 'Freight on bill'], answer: 0 };

afterEach(() => setOverrideIndex(indexOverrides([])));

describe('remapQuestionId', () => {
  it('resolves an admin replacement back to the overridden question id', () => {
    const oldId = questionId(original);
    const newId = questionId(corrected);
    setOverrideIndex(indexOverrides([
      { course_id: 'c', question_id: oldId, action: 'replace', replacement: corrected, replacement_id: newId },
    ]));
    expect(remapQuestionId(newId)).toBe(oldId);
    expect(remapQuestionId(oldId)).toBe(oldId);
  });

  it('computes the replacement id when the row does not store one', () => {
    const oldId = questionId(original);
    setOverrideIndex(indexOverrides([{ course_id: 'c', question_id: oldId, action: 'replace', replacement: corrected }]));
    expect(remapQuestionId(questionId(corrected))).toBe(oldId);
  });

  it('follows static content-review aliases, including chains', () => {
    expect(remapQuestionId('qReworded')).toBe('qOriginal');
    expect(remapQuestionId('qTwice')).toBe('qOriginal');
  });

  it('leaves unknown ids alone and survives alias cycles', () => {
    expect(remapQuestionId('qUntouched')).toBe('qUntouched');
    expect(['qLoopA', 'qLoopB']).toContain(remapQuestionId('qLoopA'));
  });
});
