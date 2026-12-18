import { INVOICE_BANK_SUGGESTIONS } from './invoice-bank-suggestions';

/**
 * Filter Nigerian bank suggestions as a staff member types a company/bank name.
 * Always keeps free-text entry possible for non-bank companies.
 */
export function filterInvoiceBankSuggestions(
  query: string,
  limit = 6
): string[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized || limit <= 0) {
    return [];
  }

  const exactMatch = INVOICE_BANK_SUGGESTIONS.find(
    (bank) => bank.name.toLowerCase() === normalized
  );
  if (exactMatch) {
    return [];
  }

  const prefixMatches: string[] = [];
  const substringMatches: string[] = [];

  for (const bank of INVOICE_BANK_SUGGESTIONS) {
    const lowerName = bank.name.toLowerCase();
    const aliases = bank.aliases ?? [];

    if (
      lowerName.startsWith(normalized) ||
      aliases.some((alias) => alias.startsWith(normalized))
    ) {
      prefixMatches.push(bank.name);
      continue;
    }

    if (
      lowerName.includes(normalized) ||
      aliases.some((alias) => alias.includes(normalized))
    ) {
      substringMatches.push(bank.name);
    }
  }

  return [...prefixMatches, ...substringMatches].slice(0, limit);
}
