// Stable content hash for a question, so identical questions share one SRS card
// everywhere and can be referenced by admin overrides.
//
// Lives in its own module (rather than in srs.js, where it started) to keep the
// import graph acyclic: courses.js → questionOverrides.js → questionId.js, with
// nothing importing back into courses.js.
//
// NOTE: this is derived from CONTENT. Editing a question's text or correct
// answer changes its id. Anything that needs identity to survive an edit — SRS
// history, override bookkeeping — must record the old and new ids explicitly
// rather than assuming the hash is stable across a correction.
//
// Term-match questions all use the same generic stem ("Match each term to its
// correct definition."), and have no single correct option, so the stem alone
// gave every one of them in a course the same id — one shared SRS card, and an
// admin suppress or replace on one hit them all. Their terms tell them apart.
function answerBasis(q) {
  if (q.answerText) return q.answerText;
  if (q.options) return q.options[q.answer] || "";
  if (Array.isArray(q.pairs)) return q.pairs.map((p) => p?.term ?? "").join("|");
  return "";
}

export function questionId(q) {
  const basis = `${q.q || q.front || q.title || ""}|${answerBasis(q)}`;
  let h = 0;
  for (let i = 0; i < basis.length; i++) {
    h = ((h << 5) - h + basis.charCodeAt(i)) | 0;
  }
  return `q${(h >>> 0).toString(36)}`;
}
