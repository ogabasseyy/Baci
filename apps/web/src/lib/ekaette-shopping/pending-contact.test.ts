import { expect, it } from 'vitest';
import { pendingContact } from './pending-contact';

it('keeps multiple replies to a request for contact details local until the next assistant turn', () => {
  const assistant = (content: string) => ({
    role: 'assistant' as const,
    content,
  });
  const history = [
    assistant('Share the recipient phone number.'),
    { role: 'user' as const, content: 'one moment' },
    { role: 'user' as const, content: 'yes' },
  ];
  expect(pendingContact(history)).toBe(true);
  expect(
    pendingContact([...history, assistant('Which phone would you like?')])
  ).toBe(false);
  expect(pendingContact([])).toBe(false);
});
