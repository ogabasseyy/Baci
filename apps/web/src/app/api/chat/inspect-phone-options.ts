import type { ChatProductResult } from '@/ai/chat-product-result';
import type { summarizePhoneFacts } from './ogabassey-phone-facts';

const MAX_INSPECTIONS = 4;

export async function inspectPhoneOptions<
  T extends {
    facts: Pick<
      ReturnType<typeof summarizePhoneFacts>,
      'min' | 'failure'
    > | null;
  },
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
    if (eligible.length === 1)
      return { status: 'inspected', value: eligible[0] };
    const failure = inspected[0]?.facts?.failure;
    if (
      failure &&
      !alternatives.length &&
      inspected.every(({ facts }) => facts?.failure === failure)
    )
      return { status: 'inspected', value: inspected[0] };
    return { status: 'ambiguous' };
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
