import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type { ReactNode } from 'react';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  it,
  vi,
} from 'vitest';

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), capture: vi.fn() }));
vi.mock('@/lib/api-client', () => ({ fetchWithCsrf: mocks.fetch }));
vi.mock('@/contexts/customer-auth-context', () => ({
  CustomerAuthProvider: ({ children }: { children: ReactNode }) => children,
  useCustomerAuth: () => ({
    isLoading: false,
    isAuthenticated: false,
    sendOtp: vi.fn(),
    verifyOtp: vi.fn(),
  }),
}));
vi.mock('@/lib/posthog/capture-client-event', () => ({
  captureClientEvent: mocks.capture,
}));

import {
  OxygenSelfieRenewalContext,
  OxygenSelfieSurfaceContext,
} from './OxygenPaymentSurfaceContext';
import { OxygenProviderFlow } from './OxygenProviderFlow';

beforeAll(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    }
  );
});
beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
afterEach(async () => {
  cleanup();
  await vi.runOnlyPendingTimersAsync();
  vi.useRealTimers();
});
afterAll(() => vi.unstubAllGlobals());

it('suppresses hosted selfie handoff and renewal when existing_bvn retains a saved selfieUrl', async () => {
  const id = '60000000-0000-4000-8000-000000000001';
  const openSelfie = vi.fn();
  const registerRenewal = vi.fn(() => () => undefined);
  const expiredToken = `header.${btoa(JSON.stringify({ exp: 1 }))}.signature`;

  mocks.fetch.mockImplementation(async (url: string) =>
    url.includes('?')
      ? Response.json({
          workflowId: id,
          stage: 'kyc_required',
          version: 2,
          environment: 'staging',
          executionEnabled: true,
          selfieBlock: 'existing_bvn',
          state: {
            validated: true,
            selfieUrl: `https://staging.d1l1k5yxed9cvn.amplifyapp.com/?securityToken=${expiredToken}`,
            kyc: {
              phone_status: 'DONE',
              bvn_status: 'DONE',
              nin_status: 'DONE',
              selfie_status: 'NOT_DONE',
              bank_status: 'DONE',
              address_status: 'NOT_DONE',
            },
          },
          approvalOtpReady: false,
          activationEnabled: false,
          settlementEnabled: false,
        })
      : Response.json({ workflow: { id } })
  );

  render(
    <OxygenSelfieSurfaceContext.Provider value={openSelfie}>
      <OxygenSelfieRenewalContext.Provider value={registerRenewal}>
        <OxygenProviderFlow
          orderId={id}
          onChooseAnotherPaymentMethod={vi.fn()}
        />
      </OxygenSelfieRenewalContext.Provider>
    </OxygenSelfieSurfaceContext.Provider>
  );

  await screen.findByText('Verification can’t be completed here');
  expect(
    screen.getByRole('button', { name: 'Choose another payment method' })
  ).toBeVisible();
  expect(openSelfie).not.toHaveBeenCalled();
  expect(registerRenewal).not.toHaveBeenCalled();
});

it('disables payment-method exit inline and in dialog callback while booking is in flight', async () => {
  const id = '60000000-0000-4000-8000-000000000001';
  const onCanChoose = vi.fn();
  let resolveBook!: (response: Response) => void;
  const pendingBook = new Promise<Response>((resolve) => {
    resolveBook = resolve;
  });

  mocks.fetch.mockImplementation(async (url: string, opts?: RequestInit) => {
    if (url.startsWith('/api/payments/oxygen/residential-context?')) {
      return Response.json({
        source: 'saved',
        pickup: false,
        address: {
          house_number: '12',
          street: 'Broad St',
          city: 'Ikeja',
          lga: 'Ikeja',
          state: 'Lagos',
        },
      });
    }
    if (
      url.startsWith('/api/payments/oxygen/workflows/actions') &&
      opts?.method === 'POST'
    ) {
      return pendingBook;
    }
    if (url.startsWith('/api/payments/oxygen/workflows/actions?')) {
      return Response.json({
        workflowId: id,
        stage: 'plan_required',
        version: 3,
        environment: 'staging',
        executionEnabled: true,
        state: {
          applicationReference: '60000000-0000-4000-8000-000000000009',
          validated: true,
          eligible: true,
          eligibleAmount: 200000,
          minimumAmount: 10000,
          maxTenure: 6,
          offers: [{ tenure: 3, loanAmount: 200000 }],
        },
        approvalOtpReady: false,
        activationEnabled: false,
        settlementEnabled: false,
      });
    }
    if (opts?.method === 'POST') {
      return Response.json({ workflow: { id } });
    }
    return Response.json({});
  });

  render(
    <OxygenProviderFlow
      orderId={id}
      productAmount={100000}
      onChooseAnotherPaymentMethod={vi.fn()}
      onCanChooseAnotherPaymentMethodChange={onCanChoose}
    />
  );

  const confirmAddress = await screen.findByRole('button', {
    name: 'Use this as my home address',
  });
  expect(onCanChoose).toHaveBeenLastCalledWith(true);
  expect(
    screen.getByRole('button', { name: 'Choose another payment method' })
  ).toBeVisible();

  fireEvent.click(confirmAddress);
  const submitPlan = await screen.findByRole('button', {
    name: 'See full breakdown',
  });
  fireEvent.click(submitPlan);

  await waitFor(() => {
    expect(onCanChoose).toHaveBeenLastCalledWith(false);
  });
  expect(
    screen.queryByRole('button', { name: 'Choose another payment method' })
  ).toBeNull();

  resolveBook(Response.json({ error: 'Booking timed out' }, { status: 500 }));
  await waitFor(() => {
    expect(onCanChoose).toHaveBeenLastCalledWith(true);
  });
});
