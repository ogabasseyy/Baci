import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { OgabasseyV2HelpSupport } from './help-support';

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

vi.mock('@/hooks/use-merchant-client', () => ({
  useMerchantSafe: () => ({ basePath: '/demo-store' }),
}));

const merchant = {
  business_name: 'Ogabassey',
  address: '12 Example Road, Ikeja',
  support_email: 'support@example.test',
  support_phone: '+234 800 000 0000',
  faq_items: [
    { question: 'How do I track my order?', answer: 'Open your order details.' },
    { question: 'What payments do you accept?', answer: 'See payment options at checkout.' },
  ],
};

it('links tracking and returns to the current store and directions to the configured address', () => {
  render(<OgabasseyV2HelpSupport merchant={merchant} />);
  expect(screen.getByRole('link', { name: 'Track Order' })).toHaveAttribute('href', '/demo-store/track-order');
  expect(screen.getByRole('link', { name: 'Returns' })).toHaveAttribute('href', '/demo-store/returns');
  expect(screen.getByRole('link', { name: /support@example.test/ })).toHaveAttribute('href', 'mailto:support@example.test');
  expect(screen.getByRole('link', { name: /234 800 000 0000/ })).toHaveAttribute('href', 'tel:+2348000000000');
  const maps = new URL(screen.getByRole('link', { name: 'Get Directions' }).getAttribute('href') ?? '');
  expect(maps.searchParams.get('query')).toContain(merchant.address);
});

it('filters from a topic without opening an unrelated FAQ', () => {
  render(<OgabasseyV2HelpSupport merchant={merchant} />);
  fireEvent.click(screen.getByRole('button', { name: merchant.faq_items[0].question }));
  expect(screen.getByText(merchant.faq_items[0].answer)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Payments' }));
  expect(screen.queryByText(merchant.faq_items[0].answer)).toBeNull();
  expect(screen.queryByText(merchant.faq_items[1].answer)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: merchant.faq_items[1].question }));
  expect(screen.getByText(merchant.faq_items[1].answer)).toBeVisible();
});

describe('Ogabassey help support contacts', () => {
  it('uses saved public contacts instead of merchant account contacts', () => {
    render(
      <OgabasseyV2HelpSupport
        merchant={{
          email: 'account@example.com',
          phone: '+2348000000000',
          support_email: ' public@example.com ',
          support_phone: ' +234 916 944 9282 ',
        }}
      />
    );
    expect(
      screen.getByRole('link', { name: /public@example\.com/ })
    ).toHaveAttribute('href', 'mailto:public@example.com');
    expect(
      screen.getByRole('link', { name: /\+234 916 944 9282/ })
    ).toHaveAttribute('href', 'tel:+2349169449282');
    expect(
      screen.queryByRole('link', { name: /account@example\.com/ })
    ).not.toBeInTheDocument();
  });

  it('keeps legacy contacts when public support values are blank', () => {
    render(
      <OgabasseyV2HelpSupport
        merchant={{
          email: 'legacy@example.com',
          phone: '+2348000000000',
          support_email: ' ',
          support_phone: ' ',
        }}
      />
    );
    expect(
      screen.getByRole('link', { name: /legacy@example\.com/ })
    ).toHaveAttribute('href', 'mailto:legacy@example.com');
    expect(
      screen.getByRole('link', { name: /\+2348000000000/ })
    ).toHaveAttribute('href', 'tel:+2348000000000');
  });

  it('normalizes fallback FAQs with approved policies when slug is ogabassey', () => {
    render(
      <OgabasseyV2HelpSupport
        merchant={{
          slug: 'ogabassey',
          business_name: 'Ogabassey',
        }}
      />
    );
    const returnQuestion = screen.getByRole('button', {
      name: /what is your return policy/i,
    });
    fireEvent.click(returnQuestion);
    expect(
      screen.getByText(
        /Report an undisclosed technical defect within 14 days of delivery/i
      )
    ).toBeInTheDocument();
    expect(screen.queryByText(/7-day return policy/i)).not.toBeInTheDocument();

    const warrantyQuestion = screen.getByRole('button', {
      name: /how does the warranty work/i,
    });
    fireEvent.click(warrantyQuestion);
    expect(
      screen.getByText(/one-year Ogabassey store warranty/i)
    ).toBeInTheDocument();
    expect(screen.queryByText(/3-month warranty/i)).not.toBeInTheDocument();

    const installmentQuestion = screen.getByRole('button', {
      name: /do you offer installment payments/i,
    });
    fireEvent.click(installmentQuestion);
    expect(
      screen.getByText(/we partner with selected financial institutions/i)
    ).toBeInTheDocument();

    const swapQuestion = screen.getByRole('button', {
      name: /can i swap my old phone/i,
    });
    fireEvent.click(swapQuestion);
    expect(
      screen.getByText(/Use our 'Swap & Trade-in' feature/i)
    ).toBeInTheDocument();
  });

  it('keeps neutral fallback FAQs without stale claims for other merchants', () => {
    render(
      <OgabasseyV2HelpSupport
        merchant={{
          slug: 'other-merchant',
          business_name: 'Other Store',
        }}
      />
    );
    const returnQuestion = screen.getByRole('button', {
      name: /what is your return policy/i,
    });
    fireEvent.click(returnQuestion);
    expect(
      screen.getByText(
        /Contact customer support to confirm return eligibility/i
      )
    ).toBeInTheDocument();
    expect(screen.queryByText(/7-day return policy/i)).not.toBeInTheDocument();

    const installmentQuestion = screen.getByRole('button', {
      name: /do you offer installment payments/i,
    });
    fireEvent.click(installmentQuestion);
    expect(
      screen.getByText(/Available payment options are shown at checkout/i)
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/we partner with selected financial institutions/i)
    ).not.toBeInTheDocument();

    const swapQuestion = screen.getByRole('button', {
      name: /can i swap my old phone/i,
    });
    fireEvent.click(swapQuestion);
    expect(
      screen.getByText(
        /Contact customer support to check whether device trade-in or swap options are available/i
      )
    ).toBeInTheDocument();
    expect(screen.queryByText(/Swap & Trade-in/i)).not.toBeInTheDocument();
  });

  it('renders passed faq_items with approved policy normalization', () => {
    render(
      <OgabasseyV2HelpSupport
        merchant={{
          slug: 'ogabassey',
          faq_items: [
            {
              question: 'What is your return policy?',
              answer: 'Old 7-day policy',
            },
          ],
        }}
      />
    );
    const returnQuestion = screen.getByRole('button', {
      name: /what is your return policy/i,
    });
    fireEvent.click(returnQuestion);
    expect(
      screen.getByText(
        /Report an undisclosed technical defect within 14 days of delivery/i
      )
    ).toBeInTheDocument();
    expect(screen.queryByText(/Old 7-day policy/i)).not.toBeInTheDocument();
  });

  it('derives support surfaces and text from storefront theme tokens without light-dark overrides', () => {
    const css = readFileSync(
      resolve(__dirname, 'help-support.css'),
      'utf8'
    );
    expect(css).toContain(
      '--support-paper: var(--store-background, var(--store-surface-paper-default, #faf8f5))'
    );
    expect(css).toContain(
      '--support-ink: var(--store-background-text, var(--store-surface-ink-default, #231f1c))'
    );
    expect(css).toContain(
      '--support-line: var(--store-border, color-mix(in srgb, var(--support-ink) 16%, var(--support-paper)))'
    );
    expect(css).toContain(
      '--support-accent: color-mix(in srgb, var(--store-accent, var(--store-primary, var(--store-swap-primary-default, #c82b30))) 76%, var(--support-ink))'
    );
    expect(css).not.toContain('light-dark(');
  });
});
