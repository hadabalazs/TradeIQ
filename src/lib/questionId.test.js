import { describe, it, expect } from 'vitest';
import { questionId } from '@/lib/questionId';

describe('questionId', () => {
  it('keeps ids of multiple-choice, sorting and flashcard questions unchanged', () => {
    // Pinned values: changing these would orphan every learner's SRS cards.
    expect(questionId({ q: 'Under FOB, risk transfers:', options: ['At destination', 'On loading at the load port'], answer: 1 })).toBe('qkvytqe');
    expect(questionId({ q: 'Order these:', options: ['a', 'b'], questionType: 'sorting' })).toBe('qivl3yr');
    expect(questionId({ front: 'Fungibility', answerText: 'Interchangeable' })).toBe('q1u5zbis');
  });

  it('gives term-match questions with the same generic stem different ids', () => {
    const stem = 'Match each term to its correct definition.';
    const a = { q: stem, questionType: 'term-match', pairs: [{ term: 'FOB', definition: 'x' }, { term: 'CIF', definition: 'y' }] };
    const b = { q: stem, questionType: 'term-match', pairs: [{ term: 'NRV', definition: 'x' }, { term: 'FIFO', definition: 'y' }] };
    expect(questionId(a)).not.toBe(questionId(b));
    expect(questionId(a)).toBe(questionId({ ...a, pairs: a.pairs.map((p) => ({ ...p })) }));
  });
});
