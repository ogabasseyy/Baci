import { act, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { expect, it, vi } from 'vitest';
import { useCart } from '@/hooks/cart/cart-context';
import { StorefrontClientShell } from './storefront-client-shell';
import { StorefrontShellBridgeContext } from './storefront-shell-bridge-context';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/first',
}));
vi.mock('@/components/storefront/chatwoot-widget', () => ({
  ChatwootWidget: ({ children }: { children: ReactNode }) => children,
}));

it('allows only the initial Ogabassey binding to yield during hydration', async () => {
  const appearance = { mode: 'light', variant: 'ogabassey' } as const;
  render(
    <StorefrontClientShell
      fallbackAppearance={appearance}
      headerSlot={null}
      dynamicSlot={
        <StorefrontShellBridgeContext.Consumer>
          {(publish) =>
            ['first', 'second'].map((slug) => (
              <button
                key={slug}
                type="button"
                onClick={() =>
                  publish?.({
                    kind: 'ready',
                    appearance,
                    chatwootConfig: null,
                    experienceState: { status: 'none' },
                    shellSnapshot: {
                      merchant: {
                        id: slug,
                        user_id: '',
                        business_name: slug,
                        business_type: 'electronics',
                        slug,
                        template_id: 'ogabassey',
                        is_published: true,
                      },
                      routingMode: 'path',
                      basePath: `/${slug}`,
                      navigationCategories: [],
                    },
                  })
                }
              >
                {slug}
              </button>
            ))
          }
        </StorefrontShellBridgeContext.Consumer>
      }
    >
      <CartBindingProbe />
    </StorefrontClientShell>
  );

  await act(async () => {
    flushSync(() => screen.getByText('first').click());
    expect(screen.getByTestId('cart-slug')).toHaveTextContent('unbound');
  });
  expect(screen.getByTestId('cart-slug')).toHaveTextContent('first');
  await act(async () => {
    flushSync(() => screen.getByText('second').click());
    expect(screen.getByTestId('cart-slug')).toHaveTextContent('second');
  });
});

function CartBindingProbe() {
  const { merchantSlug } = useCart();
  return <span data-testid="cart-slug">{merchantSlug ?? 'unbound'}</span>;
}
