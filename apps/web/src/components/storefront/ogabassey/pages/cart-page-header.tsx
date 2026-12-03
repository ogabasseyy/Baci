import { ShoppingBag } from 'lucide-react';

export function CartPageHeader({ cartCount }: { cartCount: number }) {
  return (
    <header className="ogabassey-cart-page__header">
      <div className="ogabassey-cart-page__bag" aria-hidden="true">
        <ShoppingBag size={24} />
      </div>
      <h1>
        Cart <span>({cartCount})</span>
      </h1>
    </header>
  );
}
