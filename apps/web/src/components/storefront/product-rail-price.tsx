interface ProductRailPriceProps {
  compareAtPrice?: number | null;
  formatPrice: (price: number) => string;
  price: number;
}

export function ProductRailPrice({
  compareAtPrice,
  formatPrice,
  price,
}: ProductRailPriceProps) {
  return (
    <div>
      <p className="font-bold text-sm text-store-primary">
        {formatPrice(price)}
      </p>
      {compareAtPrice && compareAtPrice > price && (
        <p className="text-xs text-muted-foreground line-through">
          {formatPrice(compareAtPrice)}
        </p>
      )}
    </div>
  );
}
