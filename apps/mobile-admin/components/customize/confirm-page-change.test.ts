import { expect, it, vi } from 'vitest';
import { confirmPageChange } from './confirm-page-change';

const alert = vi.hoisted(() => vi.fn());
vi.mock('react-native', () => ({ Alert: { alert } }));
it('only leaves the page after explicit discard', () => {
  const leave = vi.fn();
  confirmPageChange(leave);
  const [stay, discard] = alert.mock.calls[0][2];
  expect(stay.style).toBe('cancel');
  stay.onPress?.();
  expect(leave).not.toHaveBeenCalled();
  expect(discard.style).toBe('destructive');
  discard.onPress();
  expect(leave).toHaveBeenCalledOnce();
});
