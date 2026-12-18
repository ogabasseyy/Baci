import type { OxygenRuntimeSnapshot } from '@baci/shared/oxygen';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { useState } from 'react';
import { OxygenClientError } from '@/services/oxygen/errors';
import { ClosedOxygenOrderError } from '@/services/oxygen/owned-order';
import {
  OxygenCheckoutScreen,
  readOwnedOxygenOrder,
  savedCheckoutFixture,
  useOxygenWorkflow,
} from './OxygenCheckoutScreen.test-utils';

describe('OxygenCheckoutScreen error recovery', () => {
  const { capabilities, refresh } = savedCheckoutFixture();

  it('shows order history instead of a retry for a cancelled order', async () => {
    jest
      .mocked(readOwnedOxygenOrder)
      .mockRejectedValueOnce(new ClosedOxygenOrderError());
    render(<OxygenCheckoutScreen orderId="order" />);
    expect(await screen.findByText(/This order is closed/)).toBeTruthy();
    expect(screen.getByText('View my orders')).toBeTruthy();
    expect(screen.queryByText('Try again')).toBeNull();
    expect(useOxygenWorkflow).not.toHaveBeenCalled();
  });
  it('keeps a recovery action when refreshing saved progress loses capabilities', async () => {
    let refreshedCapabilities: { mobileEnabled: boolean } | null = null;
    const state = {
      snapshot: { stage: 'plan_required', state: {} },
      controller: {
        getState: () => ({
          error: null,
          capabilities: { mobileEnabled: false },
        }),
      },
      capabilities: { mobileEnabled: false },
      busy: false,
      refresh,
    };
    jest.mocked(useOxygenWorkflow).mockImplementation(() => {
      const [error, setError] = useState<Error | null>(
        () => new Error('Connection lost')
      );
      refresh.mockImplementation(async () => {
        if (refresh.mock.calls.length > 1)
          refreshedCapabilities = { mobileEnabled: false };
        setError(null);
      });
      return {
        ...state,
        error,
        capabilities: refreshedCapabilities,
      } as unknown as ReturnType<typeof useOxygenWorkflow>;
    });
    capabilities.mockResolvedValueOnce({ mobileEnabled: false });
    render(<OxygenCheckoutScreen orderId="order" />);
    const retry = await screen.findByRole('button', {
      name: 'Check for an update',
    });
    await act(async () => fireEvent.press(retry));
    expect(screen.queryByText('See payment breakdown')).toBeNull();
    expect(screen.getByText('Oxygen is temporarily unavailable')).toBeTruthy();
    await act(async () =>
      fireEvent.press(
        screen.getByRole('button', { name: 'Check for an update' })
      )
    );
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(capabilities).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('See payment breakdown')).toBeTruthy();
  });

  it('shows the saved workflow when its controller recovers the initial capability read', async () => {
    capabilities.mockRejectedValueOnce(new OxygenClientError('transport'));
    render(<OxygenCheckoutScreen orderId="order" />);
    expect(await screen.findByText('Saved workflow')).toBeTruthy();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('checks eligibility when the customer returns after following the bank-link email', async () => {
    const execute = jest.fn().mockResolvedValue(undefined);
    jest.mocked(useOxygenWorkflow).mockReturnValue({
      snapshot: {
        stage: 'eligibility_required',
        executionEnabled: true,
        state: {},
      },
      controller: { getState: () => ({}) },
      capabilities: { mobileEnabled: true },
      busy: false,
      error: new OxygenClientError('statement_link_sent', 409),
      refresh,
      execute,
    } as unknown as ReturnType<typeof useOxygenWorkflow>);
    render(<OxygenCheckoutScreen orderId="order" />);
    expect(await screen.findByText('Check your email')).toBeTruthy();
    expect(screen.getByText(/Continue saved Oxygen checkout/)).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'View my orders' })
    ).toBeEnabled();
    expect(execute).not.toHaveBeenCalled();
    await act(async () =>
      fireEvent.press(
        screen.getByRole('button', { name: 'Check for an update' })
      )
    );
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute).toHaveBeenCalledWith({ action: 'refresh_eligibility' });
    expect(refresh).not.toHaveBeenCalled();
  });

  it('shows rate-limit recovery copy when a 429 error occurs', async () => {
    jest.mocked(useOxygenWorkflow).mockReturnValue({
      snapshot: null,
      controller: null,
      capabilities: null,
      busy: false,
      error: new OxygenClientError('http', 429, 'not_dispatched'),
      refresh,
      execute: undefined,
      recover: undefined,
    });
    render(<OxygenCheckoutScreen orderId="order" />);

    expect(await screen.findByText('Please wait a moment')).toBeTruthy();
    expect(screen.getByText(/Wait a minute before checking/)).toBeTruthy();
  });

  it('renders terminal existing-BVN exit screen when selfieBlock recovery returns existing_bvn', async () => {
    jest.mocked(useOxygenWorkflow).mockReturnValue({
      snapshot: {
        workflowId: '11111111-1111-4111-8111-111111111111',
        stage: 'kyc_required',
        version: 2,
        environment: 'staging',
        executionEnabled: true,
        selfieBlock: 'existing_bvn',
        state: { validated: true },
        checkoutAddress: {},
        checkoutPhone: '',
        approvalOtpReady: false,
        activationEnabled: false,
        settlementEnabled: false,
      } as unknown as OxygenRuntimeSnapshot,
      controller: null,
      capabilities: null,
      busy: false,
      error: null,
      refresh,
      execute: undefined,
      recover: undefined,
    });
    render(<OxygenCheckoutScreen orderId="order" />);

    expect(
      await screen.findByText('Verification can’t be completed here')
    ).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: 'Check for an update' })
    ).toBeNull();
  });
});
