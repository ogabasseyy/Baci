import { fireEvent, render, screen } from '@testing-library/react';
import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/marketplace/jumia/products/export-batches/route';
import { fetchWithCsrf } from '@/lib/api-client';
import { pendingBatchConfirmations } from './pending-batch-confirmation';
import { VerifiedBatchReview } from './verified-batch-review';

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), auth: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/api-client', () => ({ fetchWithCsrf: vi.fn() }));
vi.mock('@/lib/api-auth', () => ({
  authenticateApiRequest: mocks.auth,
  hasPermission: () => true,
}));
vi.mock('@/lib/csrf', () => ({
  checkCsrfProtection: async () => ({ valid: true }),
}));
vi.mock('@/lib/get-merchant-for-api-request', () => ({
  getMerchantForApiRequest: async () => ({
    merchantId: 'f4485970-8a52-4687-95d9-84984b37129f',
  }),
  toUserAccess: (merchant: unknown) => merchant,
}));

const merchant = 'f4485970-8a52-4687-95d9-84984b37129f';
const actor = 'd4485970-8a52-4687-95d9-84984b37129f';
const reference = {
  merchantId: merchant,
  integrationId: merchant,
  selectionId: merchant,
  sourceCategoryId: merchant,
  jumiaCategoryCode: '42',
};
const digest = `jumia-exact-batch-v1:${'b'.repeat(64)}`;
const review = {
  scope: 'exact-selection',
  shopId: 'synthetic-shop',
  countryCode: 'NG',
  digest,
  expiresAt: '2126-01-01T00:00:00Z',
  selectionProductCount: 1,
  selectionItemCount: 1,
  intent: {
    merchantId: merchant,
    integrationId: merchant,
    selectionId: merchant,
    sourceCategoryId: merchant,
    businessClientCode: 'synthetic-client',
    productIds: [merchant],
    sourceVersions: [{ productId: merchant, sourceVersion: 'd'.repeat(64) }],
    items: [
      {
        productId: merchant,
        variantId: null,
        sellerSku: 'SYN-ANCHOR-PRODUCT',
        parentSku: 'SYN-ANCHOR-PRODUCT',
        jumiaCategoryCode: '42',
        mappingIntent: {},
      },
    ],
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  mocks.auth.mockResolvedValue({
    user: { id: actor },
    supabase: { rpc: mocks.rpc },
  });
  // Run the actual Next route, bounded parser, schema, auth/CSRF ordering,
  // tenant lookup and response serialization; replace only auth/DB ports.
  vi.mocked(fetchWithCsrf).mockImplementation(async (path, options) => {
    const url = new URL(String(path), 'https://synthetic.test');
    expect(url.pathname).toBe('/api/marketplace/jumia/products/export-batches');
    return POST(
      new NextRequest(url, {
        method: options?.method,
        headers: options?.headers,
        body: options?.body,
      })
    );
  });
});

it('reopening an unchanged confirmed wizard reaches the real API with the original key', async () => {
  const accepted = new Map<string, string>();
  mocks.rpc.mockImplementation(async (method, { p_request }) => {
    expect(method).toBe('handoff_jumia_export_batch_v1');
    if (!p_request.idempotencyKey) {
      expect(p_request).toEqual(reference);
      return { data: review, error: null };
    }
    expect(p_request).toEqual({
      ...reference,
      digest,
      idempotencyKey: expect.any(String),
    });
    const key = p_request.idempotencyKey;
    const replayed = accepted.has(key);
    if (!replayed) accepted.set(key, crypto.randomUUID());
    return {
      data: {
        batch_id: accepted.get(key),
        total_items: 1,
        status: 'preflight',
        replayed,
      },
      error: null,
    };
  });
  const wizard = () =>
    render(
      <VerifiedBatchReview
        actorId={actor}
        reference={reference}
        businessClientCode="synthetic-client"
        shopId="synthetic-shop"
      />
    );
  const confirm = async () => {
    fireEvent.click(
      screen.getByRole('button', { name: 'Review full Gaming batch' })
    );
    expect(await screen.findByText('SYN-ANCHOR-PRODUCT')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Stage batch intent' }));
  };
  const first = wizard();
  await confirm();
  const staged = await screen.findByText(/Staged new batch/);
  const originalId = staged.textContent?.match(/[0-9a-f-]{36}/)?.[0];
  expect(originalId).toBeTruthy();
  first.unmount();

  wizard();
  await confirm();
  const replay = await screen.findByText(/Existing batch/);
  expect(replay).toHaveTextContent(String(originalId));
  expect(accepted.size).toBe(1);
});

it.each([
  [
    '42501',
    'Marketplace sync entitlement required',
    /requires Baci Pro/,
    false,
  ],
  [
    '23505',
    'Jumia idempotency key conflicts with an existing request',
    /conflicts with an existing intent/,
    false,
  ],
  ['42501', 'permission changed', /result could not be confirmed/, true],
  ['55P03', 'source lock contention', /result could not be confirmed/, true],
] as const)('clears only a definitive refusal from the actual route: %s %s', async (code, message, description, retains) => {
  mocks.rpc.mockImplementation(async (_method, { p_request }) =>
    p_request.idempotencyKey
      ? { data: null, error: { code, message } }
      : { data: review, error: null }
  );
  render(
    <VerifiedBatchReview
      actorId={actor}
      reference={reference}
      businessClientCode="synthetic-client"
      shopId="synthetic-shop"
    />
  );
  fireEvent.click(
    screen.getByRole('button', { name: 'Review full Gaming batch' })
  );
  fireEvent.click(
    await screen.findByRole('button', { name: 'Stage batch intent' })
  );
  expect(await screen.findByRole('alert')).toHaveTextContent(description);
  const stored = pendingBatchConfirmations.load({
    actorId: actor,
    merchantId: merchant,
  });
  if (retains) expect(stored?.request.digest).toBe(digest);
  else expect(stored).toBeNull();
});
