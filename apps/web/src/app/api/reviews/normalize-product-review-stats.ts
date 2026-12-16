export interface NormalizedProductReviewStats {
  average_rating: number | null;
  review_count: number;
  rating_distribution: Record<string, number>;
  averageRating: number;
  reviewCount: number;
  distribution: Record<string, number>;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function normalizeProductReviewStats(
  statsData: unknown
): NormalizedProductReviewStats {
  const row =
    Array.isArray(statsData) &&
    statsData.length > 0 &&
    isPlainRecord(statsData[0])
      ? statsData[0]
      : null;

  const rawDist =
    row && isPlainRecord(row.rating_distribution)
      ? row.rating_distribution
      : null;

  const distribution: Record<string, number> = {
    '5': Number(rawDist?.['5'] ?? 0) || 0,
    '4': Number(rawDist?.['4'] ?? 0) || 0,
    '3': Number(rawDist?.['3'] ?? 0) || 0,
    '2': Number(rawDist?.['2'] ?? 0) || 0,
    '1': Number(rawDist?.['1'] ?? 0) || 0,
  };

  const reviewCount = Math.max(0, Number(row?.review_count ?? 0) || 0);
  const parsedAverage =
    row?.average_rating !== null && row?.average_rating !== undefined
      ? Number(row.average_rating)
      : null;
  const average_rating =
    reviewCount > 0 && parsedAverage !== null && Number.isFinite(parsedAverage)
      ? parsedAverage
      : null;

  return {
    average_rating,
    review_count: reviewCount,
    rating_distribution: distribution,
    averageRating: average_rating ?? 0,
    reviewCount,
    distribution,
  };
}
