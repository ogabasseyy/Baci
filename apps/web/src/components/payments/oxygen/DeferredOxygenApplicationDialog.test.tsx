import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('./OxygenProviderFlow', () => ({
  OxygenProviderFlow: ({
    orderId,
    productAmount,
    currency,
  }: {
    orderId: string;
    productAmount?: number;
    currency?: string;
  }) => (
    <div>
      <span>Loaded Oxygen flow for {orderId}</span>
      <span>
        Amount: {currency} {productAmount}
      </span>
    </div>
  ),
}));

import { DeferredOxygenApplicationDialog } from './DeferredOxygenApplicationDialog';

const dir = dirname(fileURLToPath(import.meta.url));

afterEach(() => {
  vi.restoreAllMocks();
});

describe('DeferredOxygenApplicationDialog', () => {
  it('keeps OxygenApplicationDialog and static CSS imports out of eager /checkout module graph', () => {
    const checkoutSource = readFileSync(
      join(dir, 'OxygenStorefrontCheckout.tsx'),
      'utf8'
    );
    const deferredSource = readFileSync(
      join(dir, 'DeferredOxygenApplicationDialog.tsx'),
      'utf8'
    );

    expect(checkoutSource).toContain('./DeferredOxygenApplicationDialog');
    expect(checkoutSource).not.toMatch(
      /^import\s+(?!type\b).*\.\/OxygenApplicationDialog/m
    );
    expect(checkoutSource).not.toMatch(/\.css['"]/);

    expect(deferredSource).toContain('createDeferredSlot');
    expect(deferredSource).toContain('CheckoutDeferredChunkBoundary');
    expect(deferredSource).not.toMatch(
      /^import\s+(?!type\b).*\.\/OxygenApplicationDialog/m
    );
    expect(deferredSource).not.toMatch(/\.css['"]/);
  });

  it('lazily loads OxygenApplicationDialog and forwards checkout props', async () => {
    HTMLDialogElement.prototype.showModal = function () {
      this.setAttribute('open', '');
    };

    render(
      <DeferredOxygenApplicationDialog
        orderId="order-123"
        merchantSlug="ogabassey"
        productAmount={250000}
        currency="NGN"
      />
    );

    await waitFor(
      () =>
        expect(
          screen.getByText('Loaded Oxygen flow for order-123')
        ).toBeVisible(),
      { timeout: 10000 }
    );
    expect(screen.getByText('Amount: NGN 250000')).toBeVisible();
  });

  it('shows inline error recovery on chunk failure and retries cleanly', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.resetModules();
    let shouldFail = true;
    vi.doMock('./OxygenApplicationDialog', async () => {
      if (shouldFail) throw new Error('Oxygen chunk failed');
      return await vi.importActual<typeof import('./OxygenApplicationDialog')>(
        './OxygenApplicationDialog'
      );
    });

    const { DeferredOxygenApplicationDialog: FreshDialog } = await import(
      './DeferredOxygenApplicationDialog'
    );

    render(
      <FreshDialog
        orderId="order-retry"
        merchantSlug="ogabassey"
        productAmount={150000}
        currency="NGN"
      />
    );

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Unable to load Oxygen financing'
    );

    shouldFail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(
      () =>
        expect(
          screen.getByText('Loaded Oxygen flow for order-retry')
        ).toBeVisible(),
      { timeout: 10000 }
    );
  });
});
