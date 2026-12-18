import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PlatformLandingStoreCta } from './platform-landing-store-cta';

const mockPush = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: mockPush,
  }),
}));

describe('PlatformLandingStoreCta', () => {
  beforeEach(() => {
    mockPush.mockReset();
  });

  it('navigates to /onboarding with source, article, category, and entered store name', () => {
    render(
      <PlatformLandingStoreCta
        source="landing"
        article="for-fashion"
        category="fashion"
      />
    );

    fireEvent.change(screen.getByLabelText(/your store name/i), {
      target: { value: 'Zuri Studio' },
    });
    fireEvent.click(
      screen.getByRole('button', { name: /preview your store free/i })
    );

    expect(mockPush).toHaveBeenCalledWith(
      '/onboarding?source=landing&article=for-fashion&category=fashion&name=Zuri+Studio'
    );
  });

  it('omits name when left empty on submit', () => {
    render(
      <PlatformLandingStoreCta source="compare" article="compare-bumpa" />
    );

    fireEvent.click(
      screen.getByRole('button', { name: /preview your store free/i })
    );

    expect(mockPush).toHaveBeenCalledWith(
      '/onboarding?source=compare&article=compare-bumpa'
    );
  });
});
