import { CartEmptyState } from './cart-empty-state';

export function CartPageEmptySection({ basePath }: { basePath: string }) {
  return (
    <div className="ogabassey-cart-page__empty">
      <CartEmptyState basePath={basePath} />
    </div>
  );
}
