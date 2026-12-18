// Grading for typed (fill-in-the-blank) answers.
//
// A fill-in question is usually a multiple-choice question with the options
// hidden, so its "answer" is the full option text — e.g. "Personal Data
// Protection Law (PDPL)". Requiring that exact string marks a learner wrong for
// typing "PDPL", dropping a hyphen or an article. Both sides are normalised and
// a few equivalent forms of the expected answer are accepted.

const LEADING_ARTICLE = /^(a|an|the)\s+/;

export function normalizeAnswer(text) {
  return String(text ?? "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9%.]+/g, " ")
    .replace(/(^|\s)\.+|\.+(\s|$)/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(LEADING_ARTICLE, "");
}

// Every form of the expected answer that counts as correct, normalised.
export function acceptedAnswerForms(answerText, extra = []) {
  const forms = new Set();
  const add = (s) => {
    const n = normalizeAnswer(s);
    if (n) forms.add(n);
  };
  const base = String(answerText ?? "");
  add(base);
  // "Long name (ABBR)" → also accept "Long name" and "ABBR".
  const parenthetical = [...base.matchAll(/\(([^)]+)\)/g)].map((m) => m[1]);
  if (parenthetical.length) {
    add(base.replace(/\([^)]*\)/g, " "));
    parenthetical.forEach(add);
  }
  for (const e of extra || []) add(e);
  return forms;
}

export function isTypedAnswerCorrect(input, question) {
  const given = normalizeAnswer(input);
  if (!given) return false;
  const forms = acceptedAnswerForms(question?.answerText, question?.acceptedAnswers);
  if (forms.has(given)) return true;
  // Ignore spacing differences ("cyber security" vs "cybersecurity").
  const squash = (s) => s.replace(/\s+/g, "");
  for (const f of forms) if (squash(f) === squash(given)) return true;
  return false;
}
