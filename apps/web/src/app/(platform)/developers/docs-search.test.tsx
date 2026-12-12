import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { DocsSearch } from './docs-search';

it('finds relevant guides without a model or remote search', async () => {
  render(<DocsSearch mode="ask" onClose={vi.fn()} />);
  fireEvent.change(screen.getByRole('searchbox'), {
    target: { value: 'How do I pay in installments?' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
  expect(
    await screen.findByRole('link', { name: /installments/i })
  ).toHaveAttribute('href', '#payments');
  expect(screen.getByText(/matched guides/i)).toBeInTheDocument();
});
it('displays a local answer with sources and releases the session', async () => {
  const destroy = vi.fn();
  vi.stubGlobal('LanguageModel', {
    availability: async () => 'available',
    create: async () => ({
      prompt: async () => 'Use an order credential.',
      destroy,
    }),
  });
  try {
    render(<DocsSearch mode="ask" onClose={vi.fn()} />);
    fireEvent.change(screen.getByRole('searchbox'), {
      target: { value: 'tracking' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
    expect(
      await screen.findByText('Use an order credential.')
    ).toBeInTheDocument();
    expect(destroy).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllGlobals();
  }
});
