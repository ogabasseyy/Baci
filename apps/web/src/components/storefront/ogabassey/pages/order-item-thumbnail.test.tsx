import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { OrderItemThumbnail } from './order-item-thumbnail';

const cdnImagePropsSpy = vi.fn();

vi.mock('@/components/storefront/cdn-format-image', () => ({
  CdnFormatImage: (props: Record<string, unknown>) => {
    cdnImagePropsSpy(props);
    return (
      <img
        alt={String(props.alt ?? '')}
        data-testid="cdn-format-image"
        src={String(props.src ?? '')}
      />
    );
  },
}));

describe('OrderItemThumbnail', () => {
  it('renders CdnFormatImage with lazy 64px thumbnail settings when src is present', () => {
    cdnImagePropsSpy.mockClear();
    const { container } = render(
      <OrderItemThumbnail src="https://cdn.ogabassey.com/order-item.webp" />
    );

    const img = container.querySelector('[data-testid="cdn-format-image"]');
    expect(img).not.toBeNull();
    expect(cdnImagePropsSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        alt: '',
        fill: true,
        loading: 'lazy',
        sizes: '64px',
        src: 'https://cdn.ogabassey.com/order-item.webp',
      })
    );
    expect(container.querySelector('svg')).toBeNull();
  });

  it('renders fallback Package icon when src is null, undefined, or empty', () => {
    for (const missingSrc of [undefined, null, '']) {
      const { container, unmount } = render(
        <OrderItemThumbnail src={missingSrc} />
      );
      expect(
        container.querySelector('[data-testid="cdn-format-image"]')
      ).toBeNull();
      const icon = container.querySelector('svg');
      expect(icon).not.toBeNull();
      expect(icon).toHaveAttribute('aria-hidden', 'true');
      unmount();
    }
  });
});
