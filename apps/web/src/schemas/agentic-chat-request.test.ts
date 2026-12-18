import { expect, it } from 'vitest';
import { agenticChatRequestSchema } from './agentic-chat-request';

const message = { role: 'user', content: 'How much is the iPhone 16?' };

it('accepts valid chat messages and a bounded session ID', () => {
  const request = { messages: [message], sessionId: 'guest:abc-123_456' };
  expect(agenticChatRequestSchema.parse(request)).toEqual(request);
});

it.each([
  { messages: [] },
  { messages: Array(51).fill(message) },
  { messages: [{ role: 'tool', content: 'unsupported' }] },
  { messages: [{ role: 'user', content: '' }] },
  { messages: [{ role: 'user', content: 'a'.repeat(10001) }] },
  { messages: [message], sessionId: 'short' },
  { messages: [message], sessionId: 'x'.repeat(129) },
])('rejects an out-of-contract chat request', (input) => {
  expect(agenticChatRequestSchema.safeParse(input).success).toBe(false);
});
