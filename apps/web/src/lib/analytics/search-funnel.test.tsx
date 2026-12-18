// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SearchFunnel, searchCheckoutRef } from './search-funnel';

const mocks = vi.hoisted(() => ({ allow: vi.fn(() => true), send: vi.fn() }));
vi.mock('@/lib/analytics-consent', () => ({ isAnalyticsAllowed: mocks.allow }));
vi.mock('./send-tracked-event', () => ({ sendTrackedEvent: mocks.send }));
afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  mocks.allow.mockReturnValue(true);
});
function mount() {
  render(
    <SearchFunnel merchantId="shop" query="phone" count={25} page={2}>
      <div data-result-id="item" data-result-position="21">
        <a href="#item">Phone</a>
        <button type="button">Compare</button>
      </div>
    </SearchFunnel>
  );
}
it('attributes only product links and scopes checkout to this merchant and 30 minutes', () => {
  mount();
  expect(mocks.send).toHaveBeenCalledWith(
    expect.objectContaining({ event_type: 'search_results', results_count: 25 })
  );
  fireEvent.click(screen.getByText('Compare'));
  expect(mocks.send).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText('Phone'));
  const click = mocks.send.mock.calls[1][0];
  expect(click).toMatchObject({
    event_type: 'search_result_click',
    merchant_id: 'shop',
    product_id: 'item',
    custom_data: { position: 21 },
  });
  expect(searchCheckoutRef('shop')).toEqual({ searchClickId: click.event_id });
  expect(searchCheckoutRef('other')).toEqual({});
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 1800001);
  expect(searchCheckoutRef('shop')).toEqual({});
});
it('does not track before consent or retain a reference on withdrawal', () => {
  mocks.allow.mockReturnValue(false);
  mount();
  fireEvent.click(screen.getByText('Phone'));
  expect(mocks.send).not.toHaveBeenCalled();
  mocks.allow.mockReturnValue(true);
  fireEvent.click(screen.getByText('Phone'));
  expect(searchCheckoutRef('shop')).toHaveProperty('searchClickId');
  mocks.allow.mockReturnValue(false);
  expect(searchCheckoutRef('shop')).toEqual({});
  mocks.allow.mockReturnValue(true);
  expect(searchCheckoutRef('shop')).toEqual({});
});
it('keeps navigation functional when storage is blocked', () => {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw Error('blocked');
  });
  mount();
  expect(fireEvent.click(screen.getByText('Phone'))).toBe(true);
  expect(searchCheckoutRef('shop')).toEqual({});
});
