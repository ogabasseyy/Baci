import { renderHook } from '@testing-library/react';
import { useContext } from 'react';
import { expect, it } from 'vitest';
import { OxygenBookingHomeContext } from './oxygen-booking-home-context';

it('starts without a confirmed address outside the checkout scope', () => {
  const { result } = renderHook(() => useContext(OxygenBookingHomeContext));
  expect(result.current[0]).toBeUndefined();
  expect(result.current[1]()).toBeUndefined();
});
