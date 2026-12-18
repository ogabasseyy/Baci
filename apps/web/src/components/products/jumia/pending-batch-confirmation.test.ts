import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchWithCsrf } from '@/lib/api-client';
import type {
  BatchReview,
  PendingBatchConfirmation,
} from '@/schemas/jumia/verified-batch-handoff';
import { pendingBatchConfirmations as pending } from './pending-batch-confirmation';

vi.mock('@/lib/api-client', () => ({ fetchWithCsrf: vi.fn() }));

const merchantId = 'c4485970-8a52-4687-95d9-84984b37129f';
const actorId = 'd4485970-8a52-4687-95d9-84984b37129f';
const scope = { actorId, merchantId };
const reference = {
  merchantId,
  integrationId: merchantId,
  selectionId: merchantId,
  sourceCategoryId: merchantId,
  jumiaCategoryCode: '42',
};
const preview: BatchReview = {
  scope: 'exact-selection',
  countryCode: 'NG',
  shopId: 'synthetic-shop',
  digest: `jumia-exact-batch-v1:${'a'.repeat(64)}`,
  expiresAt: '2126-01-01T00:00:00Z',
  selectionItemCount: 1,
  selectionProductCount: 1,
  intent: {
    ...reference,
    businessClientCode: 'synthetic-client',
    productIds: [merchantId],
    sourceVersions: [{ productId: merchantId, sourceVersion: 'c'.repeat(64) }],
    items: [
      {
        productId: merchantId,
        variantId: null,
        sellerSku: 'PS5 SLIM',
        parentSku: 'PS5 SLIM',
        jumiaCategoryCode: '42',
        mappingIntent: {},
      },
    ],
  },
};
const receipt = {
  batchId: merchantId,
  status: 'cancelled',
  totalItems: 1,
  replayed: true,
} as const;

function saveConfirmation() {
  const confirmation = pending.save(scope, reference, preview);
  if (!confirmation) throw new Error('Test confirmation was not saved');
  return confirmation;
}

function overwriteSavedValue(value: string) {
  const key = sessionStorage.key(0);
  if (!key) throw new Error('No saved confirmation to replace');
  sessionStorage.setItem(key, value);
}

const confirm = (saved: PendingBatchConfirmation) =>
  pending.confirm(scope, saved, new AbortController().signal);

beforeEach(() => {
  sessionStorage.clear();
  vi.mocked(fetchWithCsrf).mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('persisted confirmation', () => {
  it('stores a single exact confirmation before any request and isolates actor and merchant', () => {
    const saved = saveConfirmation();

    expect(pending.load(scope)).toEqual({
      request: {
        ...reference,
        digest: preview.digest,
        idempotencyKey: `r7-confirmed:${preview.digest}`,
      },
      totalItems: 1,
      shopId: 'synthetic-shop',
      businessClientCode: 'synthetic-client',
    });
    expect(pending.load({ ...scope, actorId: merchantId })).toBeNull();
    expect(pending.load({ ...scope, merchantId: actorId })).toBeNull();
    expect(
      pending.save(scope, reference, { ...preview, shopId: 'other-shop' })
    ).toBeNull();
    expect(pending.load(scope)).toEqual(saved);
    expect(fetchWithCsrf).not.toHaveBeenCalled();
  });

  it('rejects mismatched references and invalid destination evidence before writing', () => {
    expect(
      pending.save(scope, { ...reference, merchantId: actorId }, preview)
    ).toBeNull();
    expect(
      pending.save(scope, reference, { ...preview, shopId: 'oauth' })
    ).toBeNull();
    expect(sessionStorage.length).toBe(0);
  });

  it('ignores malformed JSON, oversize data, invalid scope and an old record without a destination', () => {
    const saved = saveConfirmation();
    for (const invalid of [
      '{',
      JSON.stringify(saved).padEnd(4097),
      JSON.stringify({
        ...saved,
        request: { ...saved.request, merchantId: actorId },
      }),
      JSON.stringify({ ...saved, shopId: undefined }),
    ]) {
      overwriteSavedValue(invalid);
      expect(pending.load(scope)).toBeNull();
    }
  });

  it('handles unavailable storage and never confirms an unsaved key', async () => {
    const saved = saveConfirmation();
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('Synthetic storage denial', 'SecurityError');
    });

    expect(pending.load(scope)).toBeNull();
    await expect(confirm(saved)).rejects.toThrow(
      'Pending confirmation was not saved'
    );
    expect(fetchWithCsrf).not.toHaveBeenCalled();
  });
});

describe('confirmation cleanup', () => {
  it('sends the exact saved request, clears it on a matching receipt and broadcasts the change', async () => {
    const saved = saveConfirmation();
    const changed = vi.fn();
    window.addEventListener(pending.storageEvent, changed, { once: true });
    vi.mocked(fetchWithCsrf).mockResolvedValueOnce(Response.json(receipt));

    await expect(confirm(saved)).resolves.toEqual({ receipt });

    expect(fetchWithCsrf).toHaveBeenCalledExactlyOnceWith(
      '/api/marketplace/jumia/products/export-batches',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify(saved.request),
      })
    );
    expect(pending.load(scope)).toBeNull();
    expect(changed).toHaveBeenCalledTimes(1);
    expect(saveConfirmation().request.idempotencyKey).toBe(
      saved.request.idempotencyKey
    );
  });

  it.each([
    [413, 'JUMIA_BATCH_TOO_LARGE', 'smaller selection'],
    [402, 'JUMIA_BATCH_PLAN_REQUIRED', 'requires Baci Pro'],
    [409, 'JUMIA_BATCH_KEY_CONFLICT', 'conflicts with an existing intent'],
    [409, 'JUMIA_BATCH_REVIEW_STALE', 'Refresh the Gaming preview'],
  ])('clears only the confirmed key after terminal %i %s', async (status, code, message) => {
    const saved = saveConfirmation();
    vi.mocked(fetchWithCsrf).mockResolvedValueOnce(
      Response.json({ code }, { status })
    );

    await expect(confirm(saved)).resolves.toEqual({
      refusal: expect.stringContaining(message),
    });

    expect(pending.load(scope)).toBeNull();
  });

  it.each([
    [413, { error: 'Unknown upstream response' }],
    [409, { code: 'JUMIA_BATCH_BUSY' }],
    [403, { error: 'Forbidden' }],
    [200, { ...receipt, totalItems: 2 }],
    [200, { ...receipt, replayed: false }],
    [201, { ...receipt, batchId: '' }],
  ])('keeps the original key after an unconfirmed HTTP %i response', async (status, body) => {
    const saved = saveConfirmation();
    vi.mocked(fetchWithCsrf).mockResolvedValueOnce(
      Response.json(body, { status })
    );

    await expect(confirm(saved)).rejects.toThrow('Unconfirmed batch result');

    expect(pending.load(scope)).toEqual(saved);
  });

  it('does not erase a replacement key when the older request finishes', async () => {
    const original = saveConfirmation();
    const replacement = {
      ...original,
      request: {
        ...original.request,
        idempotencyKey: 'synthetic-replacement-key',
      },
    };
    vi.mocked(fetchWithCsrf).mockImplementationOnce(async () => {
      overwriteSavedValue(JSON.stringify(replacement));
      return Response.json(receipt);
    });

    await expect(confirm(original)).resolves.toEqual({ receipt });

    expect(pending.load(scope)).toEqual(replacement);
  });
});
