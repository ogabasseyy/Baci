'use client';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { OxygenRuntimeSnapshot } from '@/schemas/oxygen-runtime-view';

vi.mock('./OxygenBookedPlanReview', () => ({
  OxygenBookedPlanReview: () => <div>BookedPlanReviewMock</div>,
}));
vi.mock('./OxygenProductSummary', () => ({
  OxygenProductSummary: () => <div>ProductSummaryMock</div>,
}));
vi.mock('./OxygenWorkflowError', () => ({
  OxygenWorkflowError: ({ error }: { error: string }) => (
    <div>WorkflowError:{error}</div>
  ),
}));
vi.mock('./oxygen-offer-refresh', () => ({
  canRefreshSavedOxygenOffers: () => false,
}));

import { OxygenBookedPlanReviewSection } from './OxygenBookedPlanReviewSection';

describe('OxygenBookedPlanReviewSection', () => {
  it('renders product summary, optional error banner, acceptance alert, and booked plan review', () => {
    render(
      <OxygenBookedPlanReviewSection
        snapshot={
          {
            workflowId: 'wf-1',
            version: 2,
            stage: 'booked',
            executionEnabled: true,
            pending: null,
            state: { bookingReference: 'BK-9' },
          } as OxygenRuntimeSnapshot
        }
        products={[
          { id: 'prod-1', name: 'Laptop', price: 100000, quantity: 1 },
        ]}
        currency="NGN"
        error="Could not confirm"
        activeLoanError={false}
        existingBvnError={false}
        errorAction={null}
        safeSelfieRetry={false}
        busy={false}
        disabled={false}
        acceptanceBusy={false}
        acceptanceError="Plan unavailable"
        submit={vi.fn(async () => true)}
        refresh={vi.fn(async () => undefined)}
        onAcceptPlan={vi.fn()}
      />
    );

    expect(screen.getByText('ProductSummaryMock')).toBeTruthy();
    expect(screen.getByText('WorkflowError:Could not confirm')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toBe('Plan unavailable');
    expect(screen.getByText('BookedPlanReviewMock')).toBeTruthy();
  });
});
