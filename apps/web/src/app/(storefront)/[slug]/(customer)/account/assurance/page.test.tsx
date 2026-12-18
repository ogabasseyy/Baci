import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('./assurance-hub-client', () => ({
  AssuranceHubClient: () => (
    <div data-testid="assurance-hub-client">Assurance Hub</div>
  ),
}));

import AssuranceHubPage, { metadata } from './page';

describe('AssuranceHubPage', () => {
  it('exports Ogabassey Assurance page metadata', () => {
    expect(metadata).toEqual({
      title: 'Ogabassey Assurance',
      description:
        'Activate protection, complete device inspection, view certificates, and file claims.',
    });
  });

  it('renders AssuranceHubClient', () => {
    render(<AssuranceHubPage />);

    expect(screen.getByTestId('assurance-hub-client')).toBeInTheDocument();
  });
});
