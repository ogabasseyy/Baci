import { act, renderHook } from '@testing-library/react-native';
import { useOxygenBookingAddress } from './use-oxygen-booking-address';

it('hides an outstanding confirmation when the application or version changes', () => {
  const dispatch = jest.fn();
  const { result, rerender } = renderHook(
    ({ scope, version }: { scope: string; version: number }) =>
      useOxygenBookingAddress(scope, version, false, undefined),
    { initialProps: { scope: 'first', version: 1 } }
  );
  act(() => result.current.run(dispatch));
  expect(result.current.prompt).not.toBeNull();
  rerender({ scope: 'first', version: 2 });
  expect(result.current.prompt).toBeNull();
  act(() => result.current.run(dispatch));
  expect(result.current.prompt).not.toBeNull();
  rerender({ scope: 'second', version: 2 });
  expect(result.current.prompt).toBeNull();
  expect(dispatch).not.toHaveBeenCalled();
});
