export interface CompareProductStatusCandidate {
  name: string;
  status?: string | null;
}

export function areCompareProductsEligible(
  left: Pick<CompareProductStatusCandidate, 'status'>,
  right: Pick<CompareProductStatusCandidate, 'status'>
): boolean {
  const isArchived = (status?: string | null) =>
    typeof status === 'string' && status.trim().toLowerCase() === 'archived';

  return !isArchived(left.status) && !isArchived(right.status);
}
