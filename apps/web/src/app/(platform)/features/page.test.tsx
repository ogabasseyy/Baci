import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import FeaturesPage from './page';

vi.mock('next/link', () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('@/components/app-body', () => ({
  default: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('@/components/platform/header', () => ({ PlatformHeader: () => null }));
vi.mock('@/components/platform/footer', () => ({ PlatformFooter: () => null }));

describe('Baci capability documentation', () => {
  it('documents merchant operating workflows beyond storefront setup', () => {
    render(<FeaturesPage />);
    for (const title of [
      'Paystack, Korapay & Bank Transfer (DVA)',
      'GIGL, Topship, Airport & Pickup Delivery',
      'Domain Purchase, DNS & Custom Sender Email',
      'Jumia Marketplace Integration',
      'Pay-for-Me Links & Instant Invoices',
      'Multi-Branch Switching & 8-Role Staff RBAC',
      'Expenses, Profit Review & Item Reconciliation',
      'Abandoned Checkout Follow-Up Queue',
      'AI Price-List Paste & Google Sheets Sync',
      'Ad Pixels, Server-Side CAPI & Spend ROAS',
      'Agentic Commerce (UCP/ACP & WebMCP)',
    ]) {
      expect(screen.getByRole('heading', { name: title })).toBeInTheDocument();
    }
  });

  it('hedges agent-protocol copy to the code-evidenced register stance', () => {
    render(<FeaturesPage />);
    expect(screen.getByText(/for authorized agents/)).toBeInTheDocument();
    expect(
      screen.getByText(/not certification, partner approval/)
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/Baci implements Agentic Commerce Protocol/)
    ).not.toBeInTheDocument();
  });

  it('keeps plan, provider and mobile platform limitations visible', () => {
    render(<FeaturesPage />);
    expect(
      screen.getByText(/Android in-app domain purchasing is not enabled/)
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Availability depends on your plan, country/)
    ).toBeInTheDocument();
    expect(screen.queryByText(/all Bumpa features/i)).not.toBeInTheDocument();
  });
});
