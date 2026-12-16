import { describe, it, expect } from 'vitest';
import { areaAcademyFor, academyName } from './academies';

const pick = (title, category) => areaAcademyFor({ title, category })?.id ?? null;

describe('areaAcademyFor', () => {
  it('maps the current catalogue to the expected academies', () => {
    expect(pick('UAE Banking Fundamentals', 'Banking & Regulation')).toBe('finiq');
    expect(pick('Open Finance & Open Banking', 'Fintech & Regulation')).toBe('finiq');
    expect(pick('IFRS & Commodity Trading', 'Finance & Accounting')).toBe('finiq');
    expect(pick('Cybersecurity Foundations', 'Technology & Security')).toBe('cyberiq');
    expect(pick('AI-Driven Cyber Threats', 'Cybersecurity')).toBe('cyberiq');
    expect(pick('Scaled Agile in the Age of AI', 'Ways of Working')).toBe('agileiq');
    expect(pick('The AI-Augmented Scrum Master', 'Agile & Delivery')).toBe('agileiq');
    expect(pick('Building a Community of Practice', 'Ways of Working')).toBe('leadiq');
  });

  it('offers no alternative when nothing matches', () => {
    expect(pick('Physical Commodity Logistics', 'Trading')).toBeNull();
    expect(areaAcademyFor(null)).toBeNull();
  });

  it('honours an explicit academy on the course, including opting out', () => {
    expect(areaAcademyFor({ title: 'Anything', academy: 'regiq' }).id).toBe('regiq');
    expect(areaAcademyFor({ title: 'Banking', academy: 'tradeiq' })).toBeNull();
    expect(areaAcademyFor({ title: 'Banking', category: 'x', academy: 'nope' })).toBeNull();
  });

  it('falls back to TradeIQ for unknown issuer ids', () => {
    expect(academyName(undefined)).toBe('TradeIQ Academy');
    expect(academyName('cyberiq')).toBe('CyberIQ Academy');
  });
});
