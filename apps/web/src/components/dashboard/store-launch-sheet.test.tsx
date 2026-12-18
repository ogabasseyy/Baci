import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StoreLaunchSheet } from './store-launch-sheet';

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    ...props
  }: {
    children: React.ReactNode;
    href: string;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

describe('StoreLaunchSheet', () => {
  const writeText = vi.fn();

  beforeEach(() => {
    writeText.mockReset().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
  });

  it('returns null when slug is missing', () => {
    const { container } = render(
      <StoreLaunchSheet
        businessName="Kemi Style"
        onOpenChange={vi.fn()}
        open={true}
        slug={null}
      />
    );

    expect(container).toBeEmptyDOMElement();
  });

  it('renders live URL, WhatsApp share link, and copy actions', async () => {
    render(
      <StoreLaunchSheet
        businessName="Kemi Style"
        onOpenChange={vi.fn()}
        open={true}
        slug="kemi-style"
      />
    );

    expect(screen.getByText('https://kemi-style.usebaci.com')).toBeVisible();

    const whatsappLink = screen.getByRole('link', {
      name: /Share to WhatsApp Status/i,
    });
    expect(whatsappLink).toHaveAttribute(
      'href',
      expect.stringContaining('https://wa.me/?text=')
    );
    expect(whatsappLink).toHaveAttribute('rel', 'noopener noreferrer');

    fireEvent.click(screen.getByRole('button', { name: /Copy link/i }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith('https://kemi-style.usebaci.com');
    });

    fireEvent.click(
      screen.getByRole('button', { name: /Copy for Instagram Bio/i })
    );
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(
        'Shop Kemi Style online: https://kemi-style.usebaci.com'
      );
    });
  });

  it('uses the merchant custom domain when configured', async () => {
    render(
      <StoreLaunchSheet
        businessName="Kemi Style"
        customDomain="kemistyle.com"
        onOpenChange={vi.fn()}
        open={true}
        slug="kemi-style"
      />
    );

    expect(screen.getByText('https://kemistyle.com')).toBeVisible();
    expect(
      screen.getByRole('link', { name: /Visit live storefront/i })
    ).toHaveAttribute('href', 'https://kemistyle.com');

    fireEvent.click(screen.getByRole('button', { name: /Copy link/i }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith('https://kemistyle.com');
    });
  });

  it('resets copied status when the sheet closes or the target store changes', async () => {
    const { rerender } = render(
      <StoreLaunchSheet
        businessName="Kemi Style"
        onOpenChange={vi.fn()}
        open={true}
        slug="kemi-style"
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /Copy link/i }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Copied/i })).toBeVisible();
    });

    rerender(
      <StoreLaunchSheet
        businessName="Ada Fashion"
        onOpenChange={vi.fn()}
        open={true}
        slug="ada-fashion"
      />
    );

    expect(screen.getByRole('button', { name: /Copy link/i })).toBeVisible();
    expect(
      screen.queryByRole('button', { name: /Copied/i })
    ).not.toBeInTheDocument();
  });
});
