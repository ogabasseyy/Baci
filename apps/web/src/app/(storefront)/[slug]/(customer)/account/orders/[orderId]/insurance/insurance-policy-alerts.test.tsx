import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { InsurancePolicyAlerts } from './insurance-policy-alerts';

describe('InsurancePolicyAlerts', () => {
  it('renders activation guidance for inspect CTA', () => {
    const { container } = render(<InsurancePolicyAlerts ctaKind="inspect" />);

    expect(screen.getByText('Activate your protection')).toBeInTheDocument();
    expect(
      screen.getByText(/Complete a quick device inspection/i)
    ).toBeInTheDocument();
    expect(container.firstElementChild).toHaveAttribute(
      'style',
      expect.stringContaining('var(--account-accent, var(--store-primary))')
    );
  });

  it('renders awaiting delivery notice', () => {
    render(<InsurancePolicyAlerts ctaKind="awaiting_delivery" />);

    expect(
      screen.getByText('Protection activates after delivery')
    ).toBeInTheDocument();
  });

  it('renders activation pending notice', () => {
    render(<InsurancePolicyAlerts ctaKind="activation_pending" />);

    expect(
      screen.getByText('Activation link is being prepared')
    ).toBeInTheDocument();
  });

  it('returns null for claim states', () => {
    for (const ctaKind of [
      'claim',
      'claim_existing',
      'claim_terminal',
    ] as const) {
      const { container } = render(<InsurancePolicyAlerts ctaKind={ctaKind} />);
      expect(container).toBeEmptyDOMElement();
    }
  });
});
