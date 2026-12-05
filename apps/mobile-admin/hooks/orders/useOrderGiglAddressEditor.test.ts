// @vitest-environment jsdom

import { act, renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useOrderGiglAddressEditor } from './useOrderGiglAddressEditor';

it('keeps complete pinned locality compact and allows manual correction when reopened', () => {
  const invalidateQuote = vi.fn();
  const { result } = renderHook(() =>
    useOrderGiglAddressEditor({
      orderId: 'order-1',
      preview: false,
      invalidateQuote,
    })
  );
  act(() => result.current.begin());
  act(() =>
    result.current.selectAddressPlace({
      address: 'Plot 14',
      city: 'Ikeja',
      state: 'Lagos',
      latitude: 6.6,
      longitude: 3.35,
    })
  );
  expect(result.current.missingFields).toEqual(['address', 'phone']);

  act(() => result.current.begin());
  expect(result.current.missingFields).toContain('city');
  act(() => result.current.updateAddressField('city', 'Port Harcourt'));
  expect(result.current.addressDraft.latitude).toBeUndefined();
  expect(invalidateQuote).toHaveBeenCalled();
});
