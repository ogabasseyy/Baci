import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ImeiCheckerGuidance } from './imei-checker-guidance';

describe('ImeiCheckerGuidance', () => {
  it('renders heading and pre-check diligence guidance paragraphs', () => {
    const { container } = render(<ImeiCheckerGuidance />);

    expect(
      screen.getByRole('heading', {
        level: 2,
        name: 'What to confirm before running an IMEI check',
      })
    ).toBeInTheDocument();
    expect(
      screen.getByText(/stolen, iCloud-locked, or refurbished/i)
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Face ID or fingerprint sensor/i)
    ).toBeInTheDocument();
    expect(
      container.querySelector('section.imei-checker-guidance')
    ).not.toBeNull();
  });
});
