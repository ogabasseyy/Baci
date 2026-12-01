import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PlatformBlogOnboardingCta } from './platform-blog-onboarding-cta';

const mockPush = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: mockPush,
  }),
}));

const SAMPLE_POST = {
  slug: 'whatsapp-sellers-online-store',
  title: 'When a WhatsApp Seller Needs an Online Store',
  category: 'Workflows',
  tags: ['whatsapp'],
  keywords: ['online store'],
};

describe('PlatformBlogOnboardingCta', () => {
  beforeEach(() => {
    mockPush.mockReset();
  });

  it('submits the entered store name to /onboarding with blog attribution', () => {
    render(<PlatformBlogOnboardingCta post={SAMPLE_POST} />);

    fireEvent.change(screen.getByLabelText(/your store name/i), {
      target: { value: 'Lagos Threads' },
    });
    fireEvent.click(
      screen.getByRole('button', { name: /preview your store/i })
    );

    expect(mockPush).toHaveBeenCalledWith(
      '/onboarding?source=blog&article=whatsapp-sellers-online-store&name=Lagos+Threads'
    );
  });

  it('navigates cleanly to /onboarding even when submitted without a store name', () => {
    render(<PlatformBlogOnboardingCta post={SAMPLE_POST} variant="compact" />);

    fireEvent.click(
      screen.getByRole('button', { name: /preview your store/i })
    );

    expect(mockPush).toHaveBeenCalledWith(
      '/onboarding?source=blog&article=whatsapp-sellers-online-store'
    );
  });
});
