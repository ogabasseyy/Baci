import type {
  OpenOxygenCheckoutOrder,
  OpenOxygenConflictChoice,
} from '@baci/shared/oxygen';
import { act, renderHook } from '@testing-library/react-native';
import { useMobileOpenOxygenConflictDialog } from './use-mobile-open-oxygen-conflict-dialog';

const OPEN_ORDER: OpenOxygenCheckoutOrder = {
  orderId: '11111111-1111-4111-8111-111111111111',
  orderNumber: 'ORD-261208-0001',
  total: 120_000,
  currency: 'NGN',
  stage: 'payment_setup',
  canCancel: true,
};

describe('useMobileOpenOxygenConflictDialog', () => {
  it('opens for an existing Oxygen order and resolves with the selected choice', async () => {
    const { result } = renderHook(() => useMobileOpenOxygenConflictDialog());
    let settled: OpenOxygenConflictChoice | undefined;

    await act(async () => {
      void result.current.requestChoice(OPEN_ORDER).then((choice) => {
        settled = choice;
      });
    });

    expect(result.current.openOrder).toEqual(OPEN_ORDER);

    await act(async () => {
      result.current.resolveChoice('cancel_and_continue');
    });

    expect(settled).toBe('cancel_and_continue');
    expect(result.current.openOrder).toBeNull();
  });

  it('settles pending and post-unmount requests with keep on unmount', async () => {
    const { result, unmount } = renderHook(() =>
      useMobileOpenOxygenConflictDialog()
    );
    let pendingResult: OpenOxygenConflictChoice | undefined;

    await act(async () => {
      void result.current.requestChoice(OPEN_ORDER).then((choice) => {
        pendingResult = choice;
      });
    });

    unmount();
    await Promise.resolve();
    expect(pendingResult).toBe('keep');

    await expect(result.current.requestChoice(OPEN_ORDER)).resolves.toBe(
      'keep'
    );
  });
});
