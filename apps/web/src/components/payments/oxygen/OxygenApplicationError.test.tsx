import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { oxygenExistingBvnMessage } from '@/lib/payments/oxygen/existing-bvn';

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock('@/lib/api-client', () => ({ fetchWithCsrf: mocks.fetch }));
vi.mock('@/lib/posthog/capture-client-event', () => ({
  captureClientEvent: vi.fn(),
}));

import { OxygenProviderFlow } from './OxygenProviderFlow';

beforeEach(() => {
  mocks.fetch.mockReset();
});

it('restores the active-loan recovery screen after reopening and a fresh page mount', async () => {
  const id = '60000000-0000-4000-8000-000000000001';
  mocks.fetch.mockImplementation(async (url: string) =>
    Response.json(
      url.includes('?')
        ? {
            workflowId: id,
            stage: 'plan_required',
            version: 4,
            environment: 'staging',
            executionEnabled: true,
            bookingBlock: 'active_loan',
            state: {
              validated: true,
              eligible: true,
              eligibilityStatus: 'completed',
            },
            approvalOtpReady: false,
            activationEnabled: false,
            settlementEnabled: false,
          }
        : { workflow: { id } }
    )
  );
  const view = render(<OxygenProviderFlow orderId={id} merchantSlug="shop" />);
  const check = async () => {
    expect(
      await screen.findByRole('heading', {
        name: 'You already have an active Oxygen loan',
      })
    ).toBeVisible();
    expect(
      screen.getByRole('link', { name: 'Contact support' })
    ).toHaveAttribute('href', '/shop/contact');
    expect(
      screen.queryByRole('button', {
        name: /Review payment plan|activate|settle/i,
      })
    ).toBeNull();
  };
  await check();
  view.rerender(
    <OxygenProviderFlow orderId={id} merchantSlug="shop" active={false} />
  );
  view.rerender(<OxygenProviderFlow orderId={id} merchantSlug="shop" active />);
  await check();
  view.unmount();
  render(<OxygenProviderFlow orderId={id} merchantSlug="shop" />);
  await check();
  expect(mocks.fetch.mock.calls.some(([url]) => url.endsWith('/actions'))).toBe(
    false
  );
});

it('tells the customer to contact support when an existing payment needs checking', async () => {
  mocks.fetch.mockResolvedValue(
    Response.json({ code: 'OXYGEN_PAYMENT_ORIGIN_UNVERIFIED' }, { status: 409 })
  );
  render(
    <OxygenProviderFlow
      orderId="60000000-0000-4000-8000-000000000001"
      merchantSlug="shop"
    />
  );
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'We need to check your existing payment before continuing. Please contact support with your order number.'
  );
  expect(screen.getByRole('link', { name: 'Contact support' })).toHaveAttribute(
    'href',
    '/shop/contact'
  );
  expect(
    screen.queryByRole('button', { name: 'Check for an update' })
  ).toBeNull();
});

it('shows terminal existing-BVN error state from GET selfieBlock without auto-firing selfie_link', async () => {
  const onChooseAnotherPaymentMethod = vi.fn();
  const id = '60000000-0000-4000-8000-000000000001';
  mocks.fetch.mockImplementation(async (url: string) =>
    Response.json(
      url.includes('?')
        ? {
            workflowId: id,
            stage: 'kyc_required',
            version: 3,
            environment: 'staging',
            executionEnabled: true,
            selfieBlock: 'existing_bvn',
            state: {
              applicationReference: '60000000-0000-4000-8000-000000000009',
              validated: true,
              kyc: {
                phone_status: 'DONE',
                bvn_status: 'DONE',
                selfie_status: 'NOT_DONE',
                nin_status: 'NOT_DONE',
                bank_status: 'NOT_DONE',
                address_status: 'NOT_DONE',
              },
            },
            checkoutPhone: '',
            checkoutAddress: {},
            approvalOtpReady: false,
            activationEnabled: false,
            settlementEnabled: false,
          }
        : { workflow: { id } }
    )
  );
  render(
    <OxygenProviderFlow
      orderId="60000000-0000-4000-8000-000000000001"
      merchantSlug="shop"
      onChooseAnotherPaymentMethod={onChooseAnotherPaymentMethod}
    />
  );

  expect(await screen.findByRole('alert')).toHaveTextContent(
    oxygenExistingBvnMessage
  );
  expect(
    screen.queryByRole('button', { name: 'Try selfie verification again' })
  ).toBeNull();
  expect(
    screen.queryByRole('button', { name: 'Check for an update' })
  ).toBeNull();
  expect(screen.getByRole('link', { name: 'Contact support' })).toHaveAttribute(
    'href',
    '/shop/contact'
  );
  fireEvent.click(
    screen.getByRole('button', { name: 'Choose another payment method' })
  );
  expect(onChooseAnotherPaymentMethod).toHaveBeenCalledTimes(1);
  // Only the workflow start POST + GET should have run — never selfie_link.
  expect(mocks.fetch).toHaveBeenCalledTimes(2);
});

it('surfaces validated 4xx OXYGEN_PROVIDER_REJECTION explanations without exposing internal errors', async () => {
  const id = '60000000-0000-4000-8000-000000000001';
  mocks.fetch.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/actions') && init?.method === 'POST') {
      return Response.json(
        {
          code: 'OXYGEN_PROVIDER_REJECTION',
          error: 'Date of birth does not match NIN record.',
          providerMessage: 'Date of birth does not match NIN record.',
        },
        { status: 409 }
      );
    }
    if (url.includes('?')) {
      return Response.json({
        workflowId: id,
        stage: 'kyc_required',
        version: 2,
        environment: 'staging',
        executionEnabled: true,
        state: {
          applicationReference: '60000000-0000-4000-8000-000000000009',
          validated: true,
          kyc: {
            phone_status: 'DONE',
            bvn_status: 'DONE',
            selfie_status: 'DONE',
            nin_status: 'NOT_DONE',
            bank_status: 'NOT_DONE',
            address_status: 'NOT_DONE',
          },
        },
        checkoutPhone: '',
        checkoutAddress: {},
        approvalOtpReady: false,
        activationEnabled: false,
        settlementEnabled: false,
      });
    }
    return Response.json({ workflow: { id } });
  });

  render(<OxygenProviderFlow orderId={id} merchantSlug="shop" />);
  const retryButton = await screen.findByRole('button', {
    name: /Try again|Verify NIN|Check/i,
  });
  fireEvent.click(retryButton);

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Date of birth does not match NIN record.'
  );
});
