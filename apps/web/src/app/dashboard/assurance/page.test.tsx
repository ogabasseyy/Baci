import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import AssuranceDashboardPage, { metadata } from './page';

vi.mock('./assurance-lifecycle-client', () => ({
  AssuranceLifecycleClient: () => (
    <div data-testid="assurance-lifecycle-client" />
  ),
}));

describe('AssuranceDashboardPage', () => {
  it('renders the dashboard lifecycle client inside a main container', () => {
    render(<AssuranceDashboardPage />);

    expect(screen.getByRole('main')).toBeTruthy();
    expect(screen.getByTestId('assurance-lifecycle-client')).toBeTruthy();
    expect(metadata.title).toContain('Ogabassey Assurance Lifecycle');
  });
});
