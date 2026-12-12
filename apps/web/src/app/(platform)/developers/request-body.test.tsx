import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { RequestBody } from './request-body';

it('keeps the expandable example valid JSON with nested items', () => {
  const body = { items: [{ listing_id: 'listing-one', quantity: 1 }] };
  render(<RequestBody body={body} />);
  const summary = screen.getByText('Example request body');
  const details = summary.closest('details');
  expect(details?.open).toBe(false);
  summary.click();
  expect(details?.open).toBe(true);
  expect(details?.querySelector('code')?.textContent).toBe(
    JSON.stringify(body, null, 2)
  );
});
