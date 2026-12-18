import { describe, expect, it, vi } from 'vitest';
import type { StaffAccess } from '@/hooks/merchant/types';
import {
  type DashboardNavFilterContext,
  filterDashboardNavItems,
} from './dashboard-nav-filter';
import { buildDashboardNavItems } from './dashboard-nav-items';

const ownerAccess: StaffAccess = {
  isStaff: false,
  isOwner: true,
  role: null,
  permissions: {},
};

function makeContext(
  overrides: Partial<DashboardNavFilterContext> = {}
): DashboardNavFilterContext {
  return {
    merchant: { slug: 'acme', business_type: 'electronics' },
    agenticMerchantSlug: null,
    staffAccess: ownerAccess,
    hasPermission: () => true,
    ...overrides,
  };
}

describe('filterDashboardNavItems', () => {
  it('shows everything to owners except tenant-gated items', () => {
    const ids = filterDashboardNavItems(
      buildDashboardNavItems(0),
      makeContext()
    ).map((item) => item.id);
    expect(ids).toContain('dashboard');
    expect(ids).toContain('migrations');
    // Santa Campaign is hidden without the agentic tenant slug.
    expect(ids).not.toContain('santa');
  });

  it('shows Santa Campaign for the configured agentic tenant', () => {
    const ids = filterDashboardNavItems(
      buildDashboardNavItems(0),
      makeContext({ agenticMerchantSlug: 'acme' })
    ).map((item) => item.id);
    expect(ids).toContain('santa');
  });

  it('hides Repairs for non-repairs business types', () => {
    const ids = filterDashboardNavItems(
      buildDashboardNavItems(0),
      makeContext({ merchant: { slug: 'acme', business_type: 'fashion' } })
    ).map((item) => item.id);
    expect(ids).not.toContain('repairs');
  });

  it('checks view permission for staff on mapped resources', () => {
    const hasPermission = vi.fn(() => false);
    const ids = filterDashboardNavItems(
      buildDashboardNavItems(0),
      makeContext({
        staffAccess: {
          isStaff: true,
          isOwner: false,
          role: 'sales_rep',
          permissions: {},
        },
        hasPermission,
      })
    ).map((item) => item.id);
    expect(ids).not.toContain('orders');
    expect(ids).not.toContain('assurance');
    expect(hasPermission).toHaveBeenCalledWith('orders', 'view');
  });

  it('filters children with the same rules as parents', () => {
    const hasPermission = vi.fn((resource: string) => resource !== 'marketing');
    const items = filterDashboardNavItems(
      buildDashboardNavItems(0),
      makeContext({
        staffAccess: {
          isStaff: true,
          isOwner: false,
          role: 'sales_rep',
          permissions: {},
        },
        hasPermission,
      })
    );
    const marketing = items.find((item) => item.id === 'marketing');
    expect(marketing).toBeUndefined();
  });

  it('shows Messages only for the configured agentic tenant', () => {
    const hidden = filterDashboardNavItems(
      buildDashboardNavItems(0),
      makeContext()
    ).map((item) => item.id);
    expect(hidden).not.toContain('messages');

    const shown = filterDashboardNavItems(
      buildDashboardNavItems(0),
      makeContext({ agenticMerchantSlug: 'acme' })
    ).map((item) => item.id);
    expect(shown).toContain('messages');
  });

  describe('Messages for staff on the configured tenant', () => {
    const staff = (hasPermission: (r: string, a: string) => boolean) =>
      filterDashboardNavItems(
        buildDashboardNavItems(0),
        makeContext({
          agenticMerchantSlug: 'acme',
          staffAccess: {
            isStaff: true,
            isOwner: false,
            role: 'sales_rep',
            permissions: {},
          },
          hasPermission,
        })
      ).map((item) => item.id);

    it('shows Messages to staff who can view customers', () => {
      const hasPermission = vi.fn(
        (resource: string, action: string) =>
          resource === 'customers' && action === 'view'
      );
      expect(staff(hasPermission)).toContain('messages');
      expect(hasPermission).toHaveBeenCalledWith('customers', 'view');
    });

    it('hides Messages from staff who cannot view customers', () => {
      expect(staff((resource) => resource !== 'customers')).not.toContain(
        'messages'
      );
    });
  });
});
