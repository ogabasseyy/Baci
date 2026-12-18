import { expect, it } from 'vitest';
import { santaLetterBrief } from './santa-letter-brief';

it('keeps draft and sending instructions separate', () => {
  const draft = santaLetterBrief('coming');
  expect(draft).toContain('Save draft');
  expect(draft).toContain('25 to 31 December');
  expect(draft).not.toContain('Sending is open');
  const open = santaLetterBrief('wishes');
  expect(open).toContain('Send to Santa');
  expect(open).toContain('by 31 December');
  expect(open).not.toContain('Drafts only');
});
it.each([
  'coming',
  'wishes',
] as const)('explains diligence without restricting guest letters during %s', (phase) => {
  const brief = santaLetterBrief(phase);
  expect(brief).toContain('including guests');
  expect(brief).toContain('optional Santa Savings Challenge');
  expect(brief).toContain('a little every day');
  expect(brief).toContain('steady effort');
  expect(brief).toContain('Nigerian Pidgin');
  expect(brief).toContain('Write the actual reply yourself');
});
