// Subject-area academies a certificate can be issued under.
//
// Every certificate is issued by TradeIQ Academy by default. Courses in a
// recognisable subject area also offer a specialist imprint (FinIQ, CyberIQ, …)
// that the learner can choose once the course is certified. It is the same
// platform and the same register — the imprint only changes the name printed on
// the certificate and shown on the verification page, which always says it is
// part of TradeIQ Academy.
//
// The ids here must match the check constraint added in migration 009.

export const DEFAULT_ACADEMY = "tradeiq";

export const ACADEMIES = {
  tradeiq: { id: "tradeiq", name: "TradeIQ Academy", area: "Trading and general" },
  finiq: { id: "finiq", name: "FinIQ Academy", area: "Banking, finance, accounting and fintech" },
  cyberiq: { id: "cyberiq", name: "CyberIQ Academy", area: "Cybersecurity and privacy" },
  agileiq: { id: "agileiq", name: "AgileIQ Academy", area: "Agile, Scrum and ways of working" },
  leadiq: { id: "leadiq", name: "LeadIQ Academy", area: "Leadership, management and communities" },
  regiq: { id: "regiq", name: "RegIQ Academy", area: "Regulation, compliance and law" },
  dataiq: { id: "dataiq", name: "DataIQ Academy", area: "Data, analytics and AI" },
};

// Checked in order; the first match wins. Security before finance so a course on
// banking security reads as CyberIQ; leadership before agile so "Building a
// Community of Practice" (filed under Ways of Working) reads as LeadIQ; agile
// before data so "Scaled Agile in the Age of AI" stays AgileIQ.
const RULES = [
  ["cyberiq", /cyber|security|infosec|privacy|threat|hacking|fraud prevention/],
  ["finiq", /bank|financ|fintech|accounting|ifrs|payment|insurance|invest|credit|treasury|lending/],
  ["leadiq", /leader|people management|community|coaching|culture|facilitat/],
  ["agileiq", /agile|scrum|kanban|\blean\b|ways of working|delivery|product owner|project management/],
  ["regiq", /regulat|compliance|legal|\blaw\b|governance|\baml\b/],
  ["dataiq", /\bdata\b|analytics|machine learning|\bai\b|artificial intelligence/],
];

export function academyName(id) {
  return (ACADEMIES[id] || ACADEMIES[DEFAULT_ACADEMY]).name;
}

// The specialist academy a course can be issued under, or null when TradeIQ is
// the only fit (commodity trading, or no recognisable area). A course can name
// one explicitly with `academy` in its JSON; "tradeiq" there turns the option off.
export function areaAcademyFor(course) {
  if (!course) return null;
  if (course.academy) {
    return course.academy !== DEFAULT_ACADEMY && ACADEMIES[course.academy] ? ACADEMIES[course.academy] : null;
  }
  const text = `${course.category || ""} ${course.title || ""}`.toLowerCase();
  for (const [id, re] of RULES) if (re.test(text)) return ACADEMIES[id];
  return null;
}
