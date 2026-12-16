export type ReviewSortOption =
  | 'newest'
  | 'oldest'
  | 'highest'
  | 'lowest'
  | 'helpful';

export interface OrderableReviewQuery<T> {
  order: (column: string, options?: { ascending?: boolean }) => T;
}

export function applyReviewSort<T extends OrderableReviewQuery<T>>(
  query: T,
  sort: ReviewSortOption
): T {
  switch (sort) {
    case 'oldest':
      return query.order('created_at', { ascending: true });
    case 'highest':
      return query
        .order('rating', { ascending: false })
        .order('created_at', { ascending: false });
    case 'lowest':
      return query
        .order('rating', { ascending: true })
        .order('created_at', { ascending: false });
    case 'helpful':
      return query
        .order('helpful_count', { ascending: false })
        .order('created_at', { ascending: false });
    default:
      return query.order('created_at', { ascending: false });
  }
}
