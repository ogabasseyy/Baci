import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { RepairsRecyclingSection } from './repairs-recycling-section';

describe('RepairsRecyclingSection', () => {
  it('renders the recycling heading and disposal callouts', () => {
    render(<RepairsRecyclingSection />);

    const recyclingHeading = screen.getByRole('heading', {
      name: /recycle responsibly/i,
    });
    const recyclingSection = recyclingHeading.closest('section');
    expect(recyclingSection).not.toBeNull();
    expect(
      within(recyclingSection as HTMLElement).getByText(
        /contact support before bringing/i
      )
    ).toBeInTheDocument();
    expect(
      within(recyclingSection as HTMLElement).getByText(
        /remove personal data before handing over a device/i
      )
    ).toBeInTheDocument();
    expect(screen.queryByText('Glass Recycling')).not.toBeInTheDocument();
  });

  it('renders the visible repair trust FAQ items', () => {
    render(<RepairsRecyclingSection />);

    expect(
      screen.getByRole('heading', { name: /before you book a repair/i })
    ).toBeInTheDocument();
    expect(
      screen.getByText(/do i get a repair quote before work starts/i)
    ).toBeInTheDocument();
    expect(
      screen.getByText(/back up important photos, messages, and files/i)
    ).toBeInTheDocument();
  });
});
