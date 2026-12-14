import { useContext } from 'react';
import { renderHook } from '@testing-library/react';
import { it, expect } from 'vitest';
import { DirectChoiceContext } from './direct-choice-context';
it('requires no parent state outside a direct shopping conversation', () => {
  expect(
    renderHook(() => useContext(DirectChoiceContext)).result.current
  ).toBeNull();
});
