import { act, renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useOxygenFormIdentity } from './use-oxygen-form-identity';

it('captures only the corrected names while retaining other form fields', () => {
  const form = document.createElement('form');
  for (const name of ['first_name', 'last_name', 'email']) {
    const input = document.createElement('input');
    input.name = name;
    input.value = 'original';
    form.append(input);
  }
  const capture = vi.fn(() => new FormData(form));
  const { result } = renderHook(() =>
    useOxygenFormIdentity({ current: form }, capture, {
      first_name: 'Ad',
      last_name: 'Obi',
    })
  );
  act(() => result.current.updateName({ first_name: 'Ada', last_name: 'Obi' }));
  expect(capture.mock.results[0].value.get('first_name')).toBe('Ada');
  expect(capture.mock.results[0].value.get('email')).toBe('original');
  expect(result.current.identity.first_name).toBe('Ada');
});
