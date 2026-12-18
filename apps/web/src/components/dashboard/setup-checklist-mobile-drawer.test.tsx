import type { WebStoreReadiness } from '@baci/shared';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { SetupChecklistMobileDrawer } from './setup-checklist-mobile-drawer';

vi.mock('next/link', () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));

vi.mock('@/components/ui/sheet', () => ({
  Sheet: ({ children }: { children: ReactNode }) => <>{children}</>,
  SheetContent: () => null,
  SheetDescription: ({ children }: { children: ReactNode }) => (
    <p>{children}</p>
  ),
  SheetHeader: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  SheetTitle: ({ children }: { children: ReactNode }) => <h2>{children}</h2>,
  SheetTrigger: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

const baseReadiness: WebStoreReadiness = {
  merchantId: '11111111-1111-4111-8111-111111111111',
  surface: 'web',
  isReady: true,
  isPublished: true,
  completedRequired: 4,
  totalRequired: 4,
  completedRecommended: 0,
  totalRecommended: 1,
  overallProgress: 80,
  storeBuild: {
    starterStoreReady: true,
    aiStatus: 'not_started',
    latestJobId: null,
    canApplyAiDraft: false,
    message: 'Store setup is ready.',
  },
  items: [
    {
      id: 'store_url',
      label: 'Set your store URL',
      description: 'Choose a unique web address.',
      completed: true,
      priority: 'required',
      category: 'store',
    },
    {
      id: 'first_product',
      label: 'Publish your first product',
      description: 'Add at least one active product.',
      completed: true,
      priority: 'required',
      category: 'products',
    },
    {
      id: 'country',
      label: 'Set your country/region',
      description: 'Choose your store country.',
      completed: true,
      priority: 'required',
      category: 'store',
    },
    {
      id: 'contact_info',
      label: 'Add contact information',
      description: 'Add email or phone.',
      completed: true,
      priority: 'required',
      category: 'store',
    },
  ],
};

function renderDrawer(readiness: WebStoreReadiness) {
  const incompleteItems = readiness.items.filter((item) => !item.completed);
  const requiredIncomplete = incompleteItems.filter(
    (item) => item.priority === 'required'
  );

  return render(
    <SetupChecklistMobileDrawer
      compact
      displayItems={incompleteItems}
      incompleteItems={incompleteItems}
      isOpen={false}
      onOpenChange={vi.fn()}
      onPublish={vi.fn()}
      publishing={false}
      readiness={readiness}
      requiredIncomplete={requiredIncomplete}
      setShowAll={vi.fn()}
      showAll={false}
    />
  );
}

describe('SetupChecklistMobileDrawer', () => {
  it('returns null when a published store has no incomplete items', () => {
    const { container } = renderDrawer({
      ...baseReadiness,
      totalRecommended: 0,
      overallProgress: 100,
    });

    expect(container).toBeEmptyDOMElement();
  });

  it('counts only recommended items when a published store has recommended and optional steps left', () => {
    renderDrawer({
      ...baseReadiness,
      items: [
        ...baseReadiness.items,
        {
          id: 'payment_method',
          label: 'Add payment method',
          description: 'Connect a payment provider.',
          completed: false,
          priority: 'recommended',
          category: 'payments',
        },
        {
          id: 'analytics',
          label: 'Add marketing pixels',
          description: 'Configure optional tracking.',
          completed: false,
          priority: 'optional',
          category: 'marketing',
        },
      ],
    });

    expect(
      screen.getByRole('button', {
        name: 'Complete Recommended Setup, 1 recommended step left',
      })
    ).toBeInTheDocument();
  });

  it('shows optional mobile copy when a published store has only optional steps left', () => {
    renderDrawer({
      ...baseReadiness,
      totalRecommended: 0,
      items: [
        ...baseReadiness.items,
        {
          id: 'analytics',
          label: 'Add marketing pixels',
          description: 'Configure optional tracking.',
          completed: false,
          priority: 'optional',
          category: 'marketing',
        },
      ],
    });

    expect(
      screen.getByRole('button', {
        name: 'Finish Optional Setup, 1 optional step left',
      })
    ).toBeInTheDocument();
    expect(
      screen.queryByText('Complete Recommended Setup')
    ).not.toBeInTheDocument();
  });

  it('reports required gaps on the mobile drawer when a published store regresses', () => {
    renderDrawer({
      ...baseReadiness,
      isReady: false,
      completedRequired: 3,
      overallProgress: 60,
      items: [
        baseReadiness.items[0],
        { ...baseReadiness.items[1], completed: false },
        baseReadiness.items[2],
        baseReadiness.items[3],
        {
          id: 'payment_method',
          label: 'Add payment method',
          description: 'Connect a payment provider.',
          completed: false,
          priority: 'recommended',
          category: 'payments',
        },
      ],
    });

    expect(
      screen.getByRole('button', {
        name: 'Finish Setup, 3 of 4 required steps done',
      })
    ).toBeInTheDocument();
    expect(
      screen.queryByText('Complete Recommended Setup')
    ).not.toBeInTheDocument();
  });
});
