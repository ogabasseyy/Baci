export interface BuyerRating {
  id: string;
  product_id: string;
  rating: number;
  status: string;
  created_at: string;
  products?: { name: string; images: string[] };
}

export interface BuyerScope {
  customerId: string;
  merchantId: string;
  merchantSlug: string;
}

export function isBuyerRating(value: unknown): value is BuyerRating {
  if (!value || typeof value !== 'object') return false;
  const row = value as Partial<BuyerRating>;
  return (
    typeof row.id === 'string' &&
    !!row.id &&
    typeof row.product_id === 'string' &&
    !!row.product_id &&
    typeof row.created_at === 'string' &&
    Number.isFinite(Date.parse(row.created_at)) &&
    typeof row.rating === 'number' &&
    Number.isInteger(row.rating) &&
    row.rating >= 1 &&
    row.rating <= 5 &&
    (row.status === 'pending' ||
      row.status === 'approved' ||
      row.status === 'rejected')
  );
}
