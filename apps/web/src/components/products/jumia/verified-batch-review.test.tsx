import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { fetchWithCsrf } from '@/lib/api-client';
import { PendingBatchRecovery } from './pending-batch-recovery';
import { VerifiedBatchReview } from './verified-batch-review';

vi.mock('@/lib/api-client', () => ({ fetchWithCsrf: vi.fn() }));
const fetchBatch = vi.mocked(fetchWithCsrf);
const id = 'c4485970-8a52-4687-95d9-84984b37129f';
const actor = 'd4485970-8a52-4687-95d9-84984b37129f';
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

it('asks for a smaller selection instead of confirming an oversized batch', async () => {
  fetchBatch.mockResolvedValueOnce(
    response({ code: 'JUMIA_BATCH_TOO_LARGE' }, 413)
  );
  render(
    <VerifiedBatchReview
      actorId={actor}
      reference={references}
      businessClientCode="synthetic-client"
      shopId="synthetic-shop"
    />
  );
  fireEvent.click(
    screen.getByRole('button', { name: 'Review full Gaming batch' })
  );
  expect(await screen.findByRole('alert')).toHaveTextContent(
    /smaller selection/
  );
  expect(
    screen.queryByRole('button', { name: 'Stage batch intent' })
  ).toBeNull();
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
      status: 'cancelled',
      replayed: true,
    })
  );
  const view = render(
    <VerifiedBatchReview
      actorId={actor}
      reference={references}
      businessClientCode="synthetic-client"
      shopId="synthetic-shop"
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
  view.unmount();
  const otherActor = render(
    <PendingBatchRecovery actorId={id} merchantId={id} />
  );
  expect(
    screen.queryByRole('button', { name: 'Retry saved batch confirmation' })
  ).toBeNull();
  otherActor.unmount();
  render(<PendingBatchRecovery actorId={actor} merchantId={id} />);
  fireEvent.click(
    await screen.findByRole('button', {
      name: 'Retry saved batch confirmation',
    })
  );
  await screen.findByText(/Existing batch.*cancelled/);
  expect(
    screen.getByText('This action did not send a feed to Jumia.')
  ).toBeVisible();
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
      actorId={actor}
      reference={references}
      businessClientCode="another-client"
      shopId="synthetic-shop"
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

it('does not send a confirmation that the browser cannot save for retry', async () => {
  const storage = vi
    .spyOn(Storage.prototype, 'setItem')
    .mockImplementationOnce(() => {
      throw new Error('synthetic unavailable session storage');
    });
  try {
    fetchBatch.mockResolvedValueOnce(response(preview));
    render(
      <VerifiedBatchReview
        actorId={actor}
        reference={references}
        businessClientCode="synthetic-client"
        shopId="synthetic-shop"
      />
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Review full Gaming batch' })
    );
    await screen.findByRole('button', { name: 'Stage batch intent' });
    fireEvent.click(screen.getByRole('button', { name: 'Stage batch intent' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'No request was sent'
    );
    expect(fetchBatch).toHaveBeenCalledTimes(1);
  } finally {
    storage.mockRestore();
  }
});

it('preserves an in-flight confirmation when the preview is replaced', async () => {
  fetchBatch.mockResolvedValueOnce(response(preview));
  let sentSignal: AbortSignal | undefined;
  fetchBatch.mockImplementationOnce((_path, options) => {
    sentSignal = options?.signal ?? undefined;
    return new Promise<Response>(() => {});
  });
  const view = render(
    <VerifiedBatchReview
      actorId={actor}
      reference={references}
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
  await screen.findByRole('button', { name: 'Stage batch intent' });
  expect(fetchBatch).toHaveBeenCalledTimes(2);
  view.unmount();
  expect(sentSignal?.aborted).toBe(true);

  const changed = render(
    <PendingBatchRecovery
      actorId={actor}
      merchantId={id}
      selectedDestination={{
        id,
        shop_id: 'another-shop',
        marketplace_key: 'synthetic-client',
        country_code: 'NG',
        is_active: true,
      }}
    />
  );
  expect(await screen.findByText(/Open Channels/)).toBeVisible();
  expect(
    screen.queryByRole('button', { name: 'Retry saved batch confirmation' })
  ).toBeNull();
  expect(fetchBatch).toHaveBeenCalledTimes(2);
  changed.rerender(
    <PendingBatchRecovery
      actorId={actor}
      merchantId={id}
      selectedDestination={null}
    />
  );
  expect(await screen.findByText(/Open Channels/)).toBeVisible();
  expect(
    screen.queryByRole('button', { name: 'Retry saved batch confirmation' })
  ).toBeNull();
  changed.unmount();

  fetchBatch.mockResolvedValueOnce(
    response({
      batchId: id,
      totalItems: 1,
      status: 'submission_unknown',
      replayed: true,
    })
  );
  render(<PendingBatchRecovery actorId={actor} merchantId={id} />);
  expect(
    await screen.findByText(
      /Saved confirmation for shop synthetic-shop · NG · synthetic-client \(1 item\)/
    )
  ).toBeVisible();
  expect(screen.getByText(/or stages it for this original shop/)).toBeVisible();
  fireEvent.click(
    await screen.findByRole('button', {
      name: 'Retry saved batch confirmation',
    })
  );
  await screen.findByText(/Existing batch.*submission_unknown/);
  expect(fetchBatch.mock.calls[2][1]?.body).toBe(
    fetchBatch.mock.calls[1][1]?.body
  );
});
