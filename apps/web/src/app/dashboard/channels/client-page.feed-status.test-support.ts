import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, type Mock } from 'vitest';

export function registerFeedStatusToastTests({
  mockCheckProductFeedStatus,
  mockRefetch,
  mockToast,
  renderConnected,
}: {
  mockCheckProductFeedStatus: Mock;
  mockRefetch: Mock;
  mockToast: Mock;
  renderConnected: () => void;
}) {
  it('shows an observation toast after an explicit feed check', async () => {
    mockCheckProductFeedStatus.mockResolvedValueOnce({
      ok: true,
      message: '2 Jumia feeds checked. Listing approval is unverified.',
    });
    const user = userEvent.setup();
    renderConnected();

    await user.click(
      screen.getByRole('button', { name: /check feed status/i })
    );

    await waitFor(() => {
      expect(mockCheckProductFeedStatus).toHaveBeenCalledWith('int-1');
    });
    expect(mockToast).toHaveBeenCalledWith({
      title: '2 Jumia feeds checked. Listing approval is unverified.',
    });
    expect(mockRefetch).toHaveBeenCalled();
  });

  it('shows an error toast when feed checks fail', async () => {
    mockCheckProductFeedStatus.mockResolvedValueOnce({
      ok: false,
      error: 'Feed lookup failed',
    });
    const user = userEvent.setup();
    renderConnected();

    await user.click(
      screen.getByRole('button', { name: /check feed status/i })
    );

    await waitFor(() => {
      expect(mockToast).toHaveBeenCalledWith({
        title: 'Feed status check failed',
        description: 'Feed lookup failed',
        variant: 'destructive',
      });
    });
  });
}
