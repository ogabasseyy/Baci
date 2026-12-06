import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { IMEI_CHECKER_PROOF_ITEMS } from './imei-checker-proof-items';
import { ImeiCheckerProofSection } from './imei-checker-proof-section';

describe('ImeiCheckerProofSection', () => {
  it('renders the heading and every proof item card', () => {
    render(<ImeiCheckerProofSection />);

    expect(
      screen.getByRole('heading', { name: 'Why Smart Buyers Always Verify' })
    ).toBeInTheDocument();
    for (const item of IMEI_CHECKER_PROOF_ITEMS) {
      expect(screen.getByText(item.title)).toBeInTheDocument();
      expect(screen.getByText(item.body)).toBeInTheDocument();
    }
  });
});
