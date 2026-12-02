import { createDecipheriv } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { createGiftCardWorkerStore } from './petrock-worker-store';

const { postgres } = vi.hoisted(() => ({ postgres: vi.fn() }));
vi.mock('postgres', () => ({ default: postgres }));

it('seals the evidence with authenticated encryption bound to the merchant order', () => {
  const evidenceKey = 'a'.repeat(64);
  const orderId = 'private-fixture-order';
  const databaseUrl = 'postgresql://database.example/postgres';
  const store = createGiftCardWorkerStore({ databaseUrl, evidenceKey });
  const [version, iv, tag, ciphertext] = store
    .seal('synthetic-code', orderId)
    .split('.');
  expect(version).toBe('v1');
  expect(postgres).toHaveBeenCalledExactlyOnceWith(
    databaseUrl,
    expect.objectContaining({
      ssl: 'verify-full',
      connection: expect.objectContaining({ role: 'gift_card_petrock_worker' }),
    })
  );
  expect(iv && tag && ciphertext).toBeTruthy();
  const decipher = createDecipheriv(
    'aes-256-gcm',
    Buffer.from(evidenceKey, 'hex'),
    Buffer.from(iv ?? '', 'base64url'),
    { authTagLength: 16 }
  );
  decipher.setAuthTag(Buffer.from(tag ?? '', 'base64url'));
  decipher.setAAD(Buffer.from(orderId));
  expect(
    decipher.update(Buffer.from(ciphertext ?? '', 'base64url')).toString() +
      decipher.final().toString()
  ).toBe('synthetic-code');
});
