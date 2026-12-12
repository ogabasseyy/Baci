import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

vi.mock('next/link', () => ({ default: 'a' }));
vi.mock('@/components/logo', () => ({ Logo: () => null }));

import { Portal } from './portal';

it('opens search with the keyboard and toggles theme', () => {
  render(
    <Portal>
      <p>Reference</p>
    </Portal>
  );
  fireEvent.keyDown(document, { key: 'k', ctrlKey: true });
  expect(screen.getByRole('searchbox')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Close search' }));
  fireEvent.click(screen.getByRole('button', { name: 'Use dark theme' }));
  expect(
    screen.getByRole('button', { name: 'Use light theme' })
  ).toBeInTheDocument();
});
