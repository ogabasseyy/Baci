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

const fixtureRow = {
  id: 'e7d31ac0-c996-4a22-a362-fc9ba7177731',
  product_id: '3633',
  amount_kobo: '650000',
  status: 'submitted',
  provider_order_id: 'supplier-1',
};

function makeStore(rows: unknown[]) {
  const sql = vi.fn().mockResolvedValue(rows);
  postgres.mockClear().mockReturnValueOnce(sql);
  return createGiftCardWorkerStore({
    databaseUrl: 'postgresql://database.example/postgres',
    evidenceKey: 'a'.repeat(64),
  });
}

it.each([
  { name: 'a missing row', rows: [] },
  {
    name: 'an unapproved product',
    rows: [{ ...fixtureRow, product_id: '3007' }],
  },
  {
    name: 'a malformed amount',
    rows: [{ ...fixtureRow, amount_kobo: 'not-money' }],
  },
  { name: 'a zero amount', rows: [{ ...fixtureRow, amount_kobo: '0' }] },
  {
    name: 'a fractional amount',
    rows: [{ ...fixtureRow, amount_kobo: '650000.5' }],
  },
])('refuses to load $name into the settlement worker', async ({ rows }) => {
  await expect(makeStore(rows).read(fixtureRow.id)).resolves.toBeNull();
});

it('reports when the atomic result capture did not accept the settlement', async () => {
  await expect(
    makeStore([{ ok: false }]).recordResult(
      fixtureRow.id,
      fixtureRow.provider_order_id,
      'reject',
      'v1.synthetic.tag.ciphertext'
    )
  ).rejects.toThrow('Fulfillment evidence was not persisted');
});
