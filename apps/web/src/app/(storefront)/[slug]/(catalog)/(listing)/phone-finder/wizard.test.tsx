import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import Finder from './finder';
import { phone } from './fixtures';

it('starts with a budget and lets shoppers skip to an empty picker', () => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  render(<Finder initialPair={[]} phones={[phone]} />);
  fireEvent.click(screen.getByText('Compare two phones'));
  expect(
    screen.getByText('Compare two phones', { selector: 'h1' })
  ).toBeVisible();
  vi.restoreAllMocks();
});
