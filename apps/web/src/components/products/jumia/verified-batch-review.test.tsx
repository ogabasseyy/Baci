import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { fetchWithCsrf } from '@/lib/api-client';
import { VerifiedBatchReview } from './verified-batch-review';

vi.mock('@/lib/api-client', () => ({ fetchWithCsrf: vi.fn() }));
const fetchBatch = vi.mocked(fetchWithCsrf);
const id = 'c4485970-8a52-4687-95d9-84984b37129f';
const references = {
  merchantId: id,
  integrationId: id,
  selectionId: id,
  sourceCategoryId: id,
  jumiaCategoryCode: '42',
};
const digest = `jumia-exact-batch-v1:${'a'.repeat(64)}`;
const preview = {
  scope: 'exact-selection',
  shopId: 'synthetic-shop',
  countryCode: 'NG',
  digest,
  expiresAt: '2126-01-01T00:00:00Z',
  selectionProductCount: 1,
  selectionItemCount: 1,
  intent: {
    merchantId: id,
    integrationId: id,
    selectionId: id,
    sourceCategoryId: id,
    businessClientCode: 'synthetic-client',
    productIds: [id],
    sourceVersions: [{ productId: id, sourceVersion: 'b'.repeat(64) }],
    items: [
      {
        productId: id,
        variantId: null,
        sellerSku: 'GPU-01',
        parentSku: 'GPU-01',
        jumiaCategoryCode: '42',
        mappingIntent: {},
      },
    ],
  },
};
const response = (body: object, status = 200) =>
  new Response(JSON.stringify(body), { status });

beforeEach(() => {
  fetchBatch.mockReset();
  sessionStorage.clear();
});

it('requires explicit exact-shop review and retries the same intent after an unknown result', async () => {
  fetchBatch.mockResolvedValueOnce(response(preview));
  fetchBatch.mockRejectedValueOnce(
    new Error('synthetic disconnected response')
  );
  fetchBatch.mockResolvedValueOnce(
    response({
      batchId: id,
      totalItems: 1,
      status: 'preflight',
      replayed: true,
    })
  );
  render(
    <VerifiedBatchReview
      reference={references}
      businessClientCode="synthetic-client"
    />
  );
  expect(
    screen.queryByRole('button', { name: 'Stage batch intent' })
  ).toBeNull();
  fireEvent.click(
    screen.getByRole('button', { name: 'Review full Gaming batch' })
  );
  await screen.findByText(/synthetic-shop/);
  expect(screen.getByText('GPU-01')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Stage batch intent' }));
  await screen.findByRole('alert');
  fireEvent.click(screen.getByRole('button', { name: 'Stage batch intent' }));
  await screen.findByText(/No products were sent to Jumia/);
  const bodies = fetchBatch.mock.calls.map(([path, options]) => {
    expect(path).toBe('/api/marketplace/jumia/products/export-batches');
    return JSON.parse(String(options?.body));
  });
  expect(bodies[0]).toEqual(references);
  expect(bodies[1]).toEqual({
    ...references,
    digest,
    idempotencyKey: expect.any(String),
  });
  expect(bodies[2]).toEqual(bodies[1]);
});

it('does not offer confirmation for a returned client other than the chosen client', async () => {
  fetchBatch.mockResolvedValueOnce(response(preview));
  render(
    <VerifiedBatchReview
      reference={references}
      businessClientCode="another-client"
    />
  );
  fireEvent.click(
    screen.getByRole('button', { name: 'Review full Gaming batch' })
  );
  await screen.findByRole('alert');
  expect(
    screen.queryByRole('button', { name: 'Stage batch intent' })
  ).toBeNull();
  expect(fetchBatch).toHaveBeenCalledTimes(1);
});
