import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import DevelopersPage, { metadata } from './page';

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    ...props
  }: {
    children: ReactNode;
    href: string;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('@/components/app-body', () => ({
  default: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock('@/components/platform/header', () => ({
  PlatformHeader: () => <header>Platform Header</header>,
}));

vi.mock('@/components/platform/footer', () => ({
  PlatformFooter: () => (
    <footer>
      <h2 className="sr-only">Baci platform footer</h2>
    </footer>
  ),
}));

describe('DevelopersPage', () => {
  it('exposes canonical metadata for Baci platform developer docs', () => {
    expect(metadata.title).toContain('Baci Developers');
    expect(metadata.alternates?.canonical).toContain('/developers');
  });

  it('renders sequential headings, API docs, MCP guidance, rate limits, and deprecation policy', () => {
    const { container } = render(<DevelopersPage />);

    const headings = Array.from(
      container.querySelectorAll('h1, h2, h3, h4, h5, h6')
    ).map((el) => Number(el.tagName.slice(1)));

    expect(headings.filter((level) => level === 1)).toHaveLength(1);
    expect(headings[0]).toBe(1);
    for (let i = 1; i < headings.length; i += 1) {
      expect(headings[i]).toBeLessThanOrEqual(headings[i - 1] + 1);
    }

    expect(
      screen.getByRole('heading', {
        level: 1,
        name: /Build commerce anywhere/i,
      })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /Read Platform llms\.txt/i })
    ).toHaveAttribute('href', '/llms.txt');
    expect(screen.getByRole('link', { name: 'Partner API' })).toHaveAttribute(
      'href',
      '#partner-api'
    );
    expect(container.querySelector('#partner-api')).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /View Platform OpenAPI/i })
    ).toHaveAttribute('href', '/openapi.json');
    expect(
      screen.getByRole('link', { name: /Submit a Storefront Template/i })
    ).toHaveAttribute('href', '/developers/submit');
    expect(
      screen.getByText(/90-day advance notice window/i)
    ).toBeInTheDocument();
    expect(screen.getByText('RateLimit-Limit')).toBeInTheDocument();
    expect(screen.getByText('RateLimit-Policy')).toBeInTheDocument();
    expect(
      screen.getByText(/Accept: application\/json, text\/event-stream/)
    ).toBeInTheDocument();
    expect(screen.getByText(/2025-11-25, 2025-06-18/)).toBeInTheDocument();
    expect(screen.getByText('MCP-Protocol-Version')).toBeInTheDocument();
  });
});
