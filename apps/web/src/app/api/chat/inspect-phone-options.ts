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
  if (tied.length > 1 && (!checkTies || tied.length > MAX_INSPECTIONS))
    return { status: 'ambiguous' };

  const inspected: T[] = await Promise.all(
    (tied.length > 1 ? tied : [preferred]).map(inspect)
  );
  const eligible = inspected.filter(({ facts }) => facts?.min !== undefined);
  if (eligible.length === 1) return { status: 'inspected', value: eligible[0] };
  if (eligible.length > 1) return { status: 'ambiguous' };

  const remaining = MAX_INSPECTIONS - inspected.length;
  for (const candidate of alternatives.slice(0, remaining)) {
    const other = await inspect(candidate);
    if (other.facts?.min !== undefined)
      return { status: 'inspected', value: other };
    inspected.push(other);
  }
  if (alternatives.length > remaining) return { status: 'incomplete' };

  const [listing] = inspected;
  const failure = listing.facts?.failure;
  return tied.length <= 1 ||
    (failure && inspected.every(({ facts }) => facts?.failure === failure))
    ? { status: 'inspected', value: listing }
    : { status: 'ambiguous' };
}
