import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { useState } from 'react';
import { OxygenClientError } from '@/services/oxygen/errors';
import {
  OxygenCheckoutScreen,
  savedCheckoutFixture,
  useOxygenWorkflow,
} from './OxygenCheckoutScreen.test-utils';

describe('OxygenCheckoutScreen error recovery', () => {
  const { capabilities, refresh } = savedCheckoutFixture();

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
});
