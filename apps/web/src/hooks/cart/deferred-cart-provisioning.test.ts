import { expect, it, vi } from 'vitest';
import { createDeferredCartProvisioning } from './deferred-cart-provisioning';

vi.mock('./shared-cart-storage', () => ({
  getCartSessionGeneration: () => 0,
}));
vi.mock('./cart-cross-tab-lock', () => ({
  isCartCookieEpochCurrent: () => true,
  peekCartCookieEpoch: () => 'current-epoch',
}));

function makeFixture() {
  const generationRef = { current: 1 };
  const ensureCart = vi.fn().mockResolvedValue({ ok: true });
  const createCartProvisioning = vi.fn(() => ({ ensureCart }));
  const pending = Promise.withResolvers<{
    createCartProvisioning: typeof createCartProvisioning;
  }>();
  const loader = vi.fn(() => pending.promise);
  const provisioning = createDeferredCartProvisioning(
    {
      enabledRef: { current: true },
      generationRef,
      linkRunRef: { current: 1 },
      cookieEpochRef: { current: { value: 'current-epoch' } },
    } as Parameters<typeof createDeferredCartProvisioning>[0],
    loader as Parameters<typeof createDeferredCartProvisioning>[1]
  );
  return {
    createCartProvisioning,
    generationRef,
    loader,
    pending,
    provisioning,
  };
}

it('loads provisioning only when a shopper needs a writable cart', async () => {
  const { createCartProvisioning, loader, pending, provisioning } =
    makeFixture();
  expect(loader).not.toHaveBeenCalled();
  const operation = provisioning.ensureCart();
  expect(loader).toHaveBeenCalledOnce();
  pending.resolve({ createCartProvisioning });
  await expect(operation).resolves.toEqual({ ok: true });
});

it('drops a shopper intent if the cart session changes during the import', async () => {
  const { createCartProvisioning, generationRef, pending, provisioning } =
    makeFixture();
  const operation = provisioning.ensureCart();
  generationRef.current += 1;
  pending.resolve({ createCartProvisioning });
  await expect(operation).resolves.toBeNull();
  expect(createCartProvisioning).not.toHaveBeenCalled();
});

it('leaves a failed chunk load retryable for the existing queue', async () => {
  const { pending, provisioning } = makeFixture();
  const operation = provisioning.ensureCart();
  pending.reject(new Error('chunk offline'));
  await expect(operation).resolves.toEqual({
    ok: false,
    code: 'temporarily_unavailable',
    retryable: true,
  });
});
