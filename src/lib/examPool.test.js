import { describe, it, expect } from "vitest";
import { buildFinalExamPool, canBeFillInBlank, diversifyQuizArray } from "./courses";

const mcq = (id, answerText = `Answer ${id}`) => ({
  q: `Question ${id}?`,
  options: [answerText, "Other one", "Other two", "Other three"],
  answer: 0,
});

function makeCourse() {
  const finalAssessment = Array.from({ length: 25 }, (_, i) => mcq(`F${i}`));
  const topicQuiz = (t) => [
    ...Array.from({ length: 6 }, (_, i) => mcq(`${t}-${i}`)),
    { q: `Order ${t}`, questionType: "sorting", options: ["a", "b", "c"] },
  ];
  return {
    id: "c",
    finalAssessment,
    modules: [1, 2, 3].map((m) => ({ id: m, topics: [1, 2].map((t) => ({ id: `t${m}${t}`, quiz: topicQuiz(`${m}${t}`) })) })),
  };
}

describe("buildFinalExamPool", () => {
  it("keeps the exam length and an authored majority", () => {
    const course = makeCourse();
    for (let run = 0; run < 20; run++) {
      const pool = buildFinalExamPool(course);
      expect(pool).toHaveLength(25);
      const authored = pool.filter((q) => q.q.startsWith("Question F")).length;
      expect(authored).toBeGreaterThanOrEqual(13);
      expect(new Set(pool.map((q) => q.q)).size).toBe(25);
    }
  });

  it("draws different questions on a retake", () => {
    const course = makeCourse();
    const a = new Set(buildFinalExamPool(course).map((q) => q.q));
    let differs = false;
    for (let run = 0; run < 5 && !differs; run++) {
      const b = buildFinalExamPool(course).map((q) => q.q);
      differs = b.filter((q) => !a.has(q)).length >= 5;
    }
    expect(differs).toBe(true);
  });

  it("returns nothing when the course has no authored final", () => {
    expect(buildFinalExamPool({ modules: makeCourse().modules })).toEqual([]);
  });
});

describe("canBeFillInBlank", () => {
  it("accepts short terms", () => {
    expect(canBeFillInBlank(mcq("x", "Phishing"))).toBe(true);
    expect(canBeFillInBlank(mcq("x", "Know your customer"))).toBe(true);
  });
  it("rejects sentences and option-dependent stems", () => {
    expect(canBeFillInBlank(mcq("x", "It reduces settlement risk a lot"))).toBe(false);
    expect(canBeFillInBlank({ ...mcq("x", "Phishing"), q: "Which of the following is a social attack?" })).toBe(false);
    expect(canBeFillInBlank({ ...mcq("x", "Phishing"), options: ["Phishing", "All of the above", "b", "c"] })).toBe(false);
  });
  it("is what diversifyQuizArray uses", () => {
    const qs = Array.from({ length: 10 }, (_, i) => ({ ...mcq(i, "A long answer sentence that nobody would type"), q: `Q${i}?` }));
    expect(diversifyQuizArray(qs, { allowSelfGraded: false }).some((q) => q.questionType === "fill-in-the-blank")).toBe(false);
  });
});
