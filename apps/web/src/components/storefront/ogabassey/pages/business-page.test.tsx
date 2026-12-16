import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { OgabasseyBusinessPage } from './business-page';

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    prefetch: _prefetch,
    ...props
  }: {
    children: ReactNode;
    href: string;
    prefetch?: boolean;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

describe('OgabasseyBusinessPage', () => {
  it('renders corporate buyback, fleet repair, honest data limits, and enquiry links', () => {
    render(
      <OgabasseyBusinessPage
        basePath=""
        businessAddress="2 Olaide Tomori Street, Ikeja, Lagos"
        merchantName="Ogabassey"
        supportEmail="support@ogabassey.com"
        supportPhone="+2348146978921"
      />
    );

    expect(
      screen.getByRole('heading', {
        level: 1,
        name: /corporate device buyback & fleet repair/i,
      })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /email corporate desk/i })
    ).toHaveAttribute('href', expect.stringContaining('mailto:support@ogabassey.com'));
    const whatsappLink = screen.getByRole('link', {
      name: /whatsapp business desk/i,
    });
    expect(whatsappLink).toHaveAttribute(
      'href',
      expect.stringContaining('https://wa.me/2348146978921')
    );
    expect(whatsappLink).toHaveAttribute('rel', 'noopener noreferrer');
    expect(
      screen.getByText(/do not issue third-party certified data destruction/i)
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /verify phone imei status/i })
    ).toHaveAttribute('href', '/imei-check');
  });
});
