import { render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ConnectionCard } from './ConnectionCard';

it('keeps the branded card on the skip-link target and hides the decorative shop', () => {
  render(
    <ConnectionCard>
      <h1>Preview your store</h1>
    </ConnectionCard>
  );
  const main = screen.getByRole('main');
  expect(main).toHaveAttribute('id', 'main-content');
  expect(within(main).getByText('Baci')).toBeVisible();
  expect(within(main).getByRole('heading')).toHaveTextContent(
    'Preview your store'
  );
  expect(main.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  expect(screen.queryByRole('img')).toBeNull();
});

it('leaves the connection decision to the caller and preserves literal store names', () => {
  const approve = vi.fn();
  const name = 'A & B <em>Studio</em>';
  render(
    <ConnectionCard>
      <p>{name}</p>
      <button type="button" onClick={approve}>
        Connect store
      </button>
    </ConnectionCard>
  );
  expect(screen.getByText(name)).toBeVisible();
  expect(approve).not.toHaveBeenCalled();
  screen.getByRole('button', { name: 'Connect store' }).click();
  expect(approve).toHaveBeenCalledTimes(1);
});
