import { describe, expect, it } from 'vitest';
import { santaChatSchema, santaCustomerEmail } from './santa-chat';

describe('Santa chat request', () => {
  const messages = [{ role: 'user', content: 'Hello' }];

  it('normalizes optional customer email', () => {
    expect(
      santaChatSchema.parse({ messages, customerEmail: ' Ada@Example.com ' })
        .customerEmail
    ).toBe('ada@example.com');
    expect(santaChatSchema.parse({ messages }).customerEmail).toBeUndefined();
  });

  it('rejects addresses that cannot be sent to the chat API', () => {
    const customerEmail = `${'a'.repeat(64)}@${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(60)}.com`;
    expect(santaCustomerEmail.safeParse(customerEmail).success).toBe(false);
    expect(santaChatSchema.safeParse({ messages, customerEmail }).success).toBe(
      false
    );
  });
});
