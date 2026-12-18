import { describe, it, expect } from "vitest";
import { normalizeAnswer, isTypedAnswerCorrect } from "./answerMatch";

const q = (answerText, extra) => ({ answerText, acceptedAnswers: extra });

describe("normalizeAnswer", () => {
  it("lowercases, strips punctuation, articles and accents", () => {
    expect(normalizeAnswer("  The Know-Your-Customer  check! ")).toBe("know your customer check");
    expect(normalizeAnswer("Café")).toBe("cafe");
    expect(normalizeAnswer("R&D")).toBe("r and d");
  });
  it("keeps decimals and percentages", () => {
    expect(normalizeAnswer("4.5%")).toBe("4.5%");
    expect(normalizeAnswer("End.")).toBe("end");
  });
});

describe("isTypedAnswerCorrect", () => {
  it("accepts the full answer in any case", () => {
    expect(isTypedAnswerCorrect("personal data protection law (pdpl)", q("Personal Data Protection Law (PDPL)"))).toBe(true);
  });
  it("accepts the abbreviation or the long form alone", () => {
    const question = q("Personal Data Protection Law (PDPL)");
    expect(isTypedAnswerCorrect("PDPL", question)).toBe(true);
    expect(isTypedAnswerCorrect("Personal Data Protection Law", question)).toBe(true);
  });
  it("ignores hyphens, spacing and a leading article", () => {
    expect(isTypedAnswerCorrect("multi factor authentication", q("Multi-factor authentication"))).toBe(true);
    expect(isTypedAnswerCorrect("cyber security", q("Cybersecurity"))).toBe(true);
    expect(isTypedAnswerCorrect("the central bank", q("Central bank"))).toBe(true);
  });
  it("accepts authored alternatives", () => {
    expect(isTypedAnswerCorrect("KYC", q("Know your customer", ["KYC"]))).toBe(true);
  });
  it("rejects wrong and empty answers", () => {
    expect(isTypedAnswerCorrect("PDPA", q("Personal Data Protection Law (PDPL)"))).toBe(false);
    expect(isTypedAnswerCorrect("   ", q("Anything"))).toBe(false);
    expect(isTypedAnswerCorrect("law", q("Personal Data Protection Law (PDPL)"))).toBe(false);
  });
});
