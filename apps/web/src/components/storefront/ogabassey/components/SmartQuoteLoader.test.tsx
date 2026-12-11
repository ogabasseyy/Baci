import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SmartQuoteLoader } from './SmartQuoteLoader';

describe('SmartQuoteLoader', () => {
  it('shows live courier lookup copy instead of premature rate confirmation', () => {
    render(<SmartQuoteLoader />);

    expect(
      screen.getByText('Checking live courier options for your address...')
    ).toBeInTheDocument();
    expect(
      screen.queryByText('Found great rates for your location')
    ).not.toBeInTheDocument();
  });
});
