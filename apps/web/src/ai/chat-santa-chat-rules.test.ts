import { describe, expect, it } from 'vitest';
import { SANTA_CHAT_RULES } from './chat-santa-chat-rules';

describe('SANTA_CHAT_RULES', () => {
  it('covers sharing wishes, the naughty list, secret numbers and the team', () => {
    expect(SANTA_CHAT_RULES).toContain('Sharing wishes');
    expect(SANTA_CHAT_RULES).toContain('naughty list');
    expect(SANTA_CHAT_RULES).toContain('Maximum Discount');
    expect(SANTA_CHAT_RULES).not.toContain('ACTION:ASK_TEAM');
    expect(SANTA_CHAT_RULES).not.toContain('{{PRICE');
  });

  it('never names a provider or the chat software to the model', () => {
    expect(SANTA_CHAT_RULES).not.toMatch(
      /chatwoot|paystack|korapay|kuda|monnify|piggyvest|credit direct/i
    );
  });
});
