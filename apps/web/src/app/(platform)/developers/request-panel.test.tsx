import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { RequestPanel } from './request-panel';

it('switches language and copies only the current request', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText },
    configurable: true,
  });
  render(<RequestPanel selected="quotes" onSelect={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Python' }));
  fireEvent.click(screen.getByRole('button', { name: 'Copy request' }));
  expect(await screen.findByText('Copied')).toBeInTheDocument();
  expect(writeText).toHaveBeenCalledWith(
    expect.stringContaining('import requests')
  );
  expect(writeText).toHaveBeenCalledWith(
    expect.stringContaining('QUOTE_TOKEN')
  );
});
