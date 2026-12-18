'use client';

import { ArrowRight, Heart, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { type ReactNode, useState } from 'react';
import { CdnFormatImage } from '@/components/storefront/cdn-format-image';
import { useCustomerAuth } from '@/contexts/customer-auth-context';
import { useMerchantSafe } from '@/hooks/use-merchant-client';
import { asRoute, joinRouteBasePath } from '@/lib/routes';
import { getStorefrontProductHref } from '@/lib/storefront-product-href';
import { useV2Saved } from '../providers/v2-saved-context';
import './saved-page.css';

export function SavedPage({
  accountWishlist,
  initialView = 'device',
}: {
  accountWishlist: ReactNode;
  initialView?: 'device' | 'account';
}) {
  const { isAuthenticated, isLoading } = useCustomerAuth();
  const basePath = useMerchantSafe()?.basePath ?? '';
  const { savedItems, toggleSaved, isHydrated } = useV2Saved();
  const [view, setView] = useState(initialView);
  const browseHref = asRoute(joinRouteBasePath(basePath, '/products'));
  const wishlistHref = joinRouteBasePath(basePath, '/wishlist?view=account');
  const loginHref = asRoute(
    `${joinRouteBasePath(basePath, '/account/login')}?${new URLSearchParams({ redirect: wishlistHref })}`
  );

  return (
    <div className="oga-wishlist">
      <header className="oga-wishlist-heading">
        <div>
          <h1>Your Wish List</h1>
          <p>
            Keep the products you like together for when you’re ready to shop.
          </p>
        </div>
        {view === 'device' && isHydrated && (
          <span className="oga-wishlist-count" aria-live="polite">
            {savedItems.length} saved{' '}
            {savedItems.length === 1 ? 'item' : 'items'}
          </span>
        )}
      </header>

      <div
        className="oga-wishlist-switch"
        role="group"
        aria-label="Choose wish list"
      >
        <button
          type="button"
          aria-pressed={view === 'device'}
          onClick={() => setView('device')}
        >
          Saved on this device
        </button>
        <button
          type="button"
          aria-pressed={view === 'account'}
          onClick={() => setView('account')}
        >
          Account wishlist
        </button>
      </div>

      {view === 'account' ? (
        isAuthenticated ? (
          <div className="oga-wishlist-account">{accountWishlist}</div>
        ) : (
          <section className="oga-wishlist-state" aria-label="Account wishlist">
            {isLoading ? (
              <p role="status">Loading your account…</p>
            ) : (
              <>
                <h2>Sign in to view account saves</h2>
                <Link href={loginHref} className="oga-wishlist-cta">
                  Sign in
                </Link>
              </>
            )}
          </section>
        )
      ) : !isHydrated ? (
        <p className="oga-wishlist-state" role="status">
          Loading saved items…
        </p>
      ) : savedItems.length === 0 ? (
        <section
          className="oga-wishlist-state"
          aria-labelledby="oga-wishlist-empty"
        >
          <Heart size={28} aria-hidden="true" />
          <h2 id="oga-wishlist-empty">No saved items yet</h2>
          <p>Tap the heart on a product to save it here.</p>
          <Link href={browseHref} className="oga-wishlist-cta">
            Browse products <ArrowRight size={17} aria-hidden="true" />
          </Link>
        </section>
      ) : (
        <ul className="oga-wishlist-grid" aria-label="Saved products">
          {savedItems.map((product) => (
            <li className="oga-wishlist-card" key={product.id}>
              <Link
                href={getStorefrontProductHref(product, basePath)}
                prefetch={false}
                className="oga-wishlist-product"
              >
                <div className="oga-wishlist-image ogabassey-product-card-image-surface">
                  <CdnFormatImage
                    src={product.image}
                    alt=""
                    fill
                    sizes="(max-width: 767px) 50vw, (max-width: 1023px) 33vw, 25vw"
                  />
                </div>
                <div className="oga-wishlist-product-info">
                  {product.category && <p>{product.category}</p>}
                  <h2>{product.name}</h2>
                  <strong>{product.price}</strong>
                </div>
              </Link>
              <button
                type="button"
                aria-label={`Remove ${product.name} from wishlist`}
                className="oga-wishlist-remove"
                onClick={() => toggleSaved(product)}
              >
                <Trash2 size={17} aria-hidden="true" /> Remove
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
