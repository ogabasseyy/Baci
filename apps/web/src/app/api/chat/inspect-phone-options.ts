import type { ChatProductResult } from '@/ai/chat-product-result';

const MAX_INSPECTIONS = 4;

export async function inspectPhoneOptions<
  T extends { facts: { min?: number } | null },
>(input: {
  preferred: ChatProductResult;
  tied: ChatProductResult[];
  alternatives: ChatProductResult[];
  checkTies: boolean;
  inspect: (candidate: ChatProductResult) => Promise<T>;
}): Promise<
  { status: 'ambiguous' | 'incomplete' } | { status: 'inspected'; value: T }
> {
  const { preferred, tied, alternatives, checkTies, inspect } = input;
  if (tied.length > 1) {
    if (!checkTies || tied.length > MAX_INSPECTIONS)
      return { status: 'ambiguous' };
    const inspected = await Promise.all(tied.map(inspect));
    const eligible = inspected.filter(({ facts }) => facts?.min !== undefined);
    return eligible.length === 1
      ? { status: 'inspected', value: eligible[0] }
      : { status: 'ambiguous' };
  }
  const listing = await inspect(preferred);
  if (listing.facts?.min !== undefined)
    return { status: 'inspected', value: listing };
  for (const candidate of alternatives.slice(0, MAX_INSPECTIONS - 1)) {
    const other = await inspect(candidate);
    if (other.facts?.min !== undefined)
      return { status: 'inspected', value: other };
  }
  return alternatives.length >= MAX_INSPECTIONS
    ? { status: 'incomplete' }
    : { status: 'inspected', value: listing };
}
