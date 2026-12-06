import { normalizeMoneyCurrency } from '@baci/shared/money';

export function resolveSearchAssistanceCurrency(
  currency?: string
): string | null {
  if (!currency) return null;
  try {
    return normalizeMoneyCurrency(currency);
  } catch {
    return null;
  }
}
