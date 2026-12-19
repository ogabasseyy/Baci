import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import Finder from './finder';
import { phone, pro } from './fixtures';

afterEach(() => {
  window.history.replaceState(null, '', '/');
  vi.restoreAllMocks();
});
it('opens shared comparisons without a wizard and restores older fragments', () => {
  window.history.replaceState(null, '', '/#a,b');
  render(<Finder phones={[phone, pro]} initialPair={[]} />);
  expect(screen.getByText('Which phone fits you?')).toBeVisible();
  expect(new URL(location.href).searchParams.get('compare')).toBe('a,b');
});
it('allows either slot first and requires confirmation before comparing', () => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  render(<Finder phones={[phone, pro]} initialPair={[]} startPicking />);
  const submit = screen.getByRole('button', { name: 'Compare phones' });
  expect(submit).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Choose phone 2' }));
  fireEvent.click(screen.getByText('Pro'));
  fireEvent.click(screen.getByRole('button', { name: 'Choose phone 1' }));
  fireEvent.click(screen.getByText('HOT'));
  fireEvent.click(submit);
  expect(screen.getByText('Which phone fits you?')).toBeVisible();
  expect(new URL(location.href).searchParams.get('compare')).toBe('a,b');
});
