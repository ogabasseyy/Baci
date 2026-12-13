export interface QuizFact {
  id: string;
  source: 'brand' | 'catalog' | 'merchant_note';
  text: string;
}

export interface QuizProductContext {
  facts: QuizFact[];
}

export interface BuildQuizFactsInput {
  catalogProducts?: readonly {
    description: string | null;
    name: string | null;
  }[];
  prizeName?: string | null;
  sponsorName?: string | null;
  sponsorProductName?: string | null;
  sponsorTagline?: string | null;
  studyNotes?: readonly string[];
}

const MAX_FACTS = 24;
const MAX_FACT_LENGTH = 240;
const MAX_CATALOG_FACTS = 14;
const MIN_ATOMIC_FACT_LENGTH = 6;

function clean(value: string | null | undefined): string | null {
  const text = value?.replace(/\s+/g, ' ').trim();
  return text ? text.slice(0, MAX_FACT_LENGTH) : null;
}

function splitCommaList(clause: string): string[] {
  const parts = clause
    .split(/,\s+(?:and\s+)?/)
    .map((part) => part.trim())
    .filter(Boolean);
  const standalone = parts.every(
    (part) => part.length >= MIN_ATOMIC_FACT_LENGTH
  );
  const allSpecs = parts.every((part) => /\d/.test(part));
  // Only split comma lists when every item carries a numeric specification;
  // prose lists with a shared subject or qualifier (e.g. "not compatible with
  // chargers, cables, or adapters") stay intact.
  return standalone && parts.length >= 2 && allSpecs ? parts : [clause];
}

/** Splits a description into one fact per sentence, bullet, or spec clause. */
export function splitAtomicFacts(description: string): string[] {
  return description
    .replace(/<[^>]*>/g, ' ')
    .split(/(?<=[.!?])\s+|\n+|\s[|•·]\s|^[-*•]\s|;\s*/)
    .flatMap((sentence) => splitCommaList(sentence))
    .map((fact) => clean(fact.replace(/^[-*•\s]+/, '').replace(/[.;]+$/, '')))
    .filter(
      (fact): fact is string =>
        fact !== null && fact.length >= MIN_ATOMIC_FACT_LENGTH
    )
    .slice(0, MAX_CATALOG_FACTS);
}

/**
 * Builds the grounded fact list the generator may use. Merchant study notes come
 * first because they are the most deliberate input; ids (f1, f2, ...) are stable
 * for a given input so questions can cite them via `factIds`.
 */
export function buildQuizFacts(input: BuildQuizFactsInput): QuizFact[] {
  const candidates: Omit<QuizFact, 'id'>[] = [];

  for (const note of input.studyNotes ?? []) {
    const text = clean(note);
    if (text) candidates.push({ source: 'merchant_note', text });
  }

  const prize = clean(input.prizeName);
  if (prize)
    candidates.push({ source: 'brand', text: `The prize is: ${prize}.` });
  const sponsor = clean(input.sponsorName);
  if (sponsor) {
    candidates.push({ source: 'brand', text: `The sponsor is ${sponsor}.` });
  }
  const tagline = clean(input.sponsorTagline);
  if (tagline) {
    candidates.push({ source: 'brand', text: `Sponsor tagline: ${tagline}` });
  }
  const sponsorProduct = clean(input.sponsorProductName);
  if (sponsorProduct) {
    candidates.push({
      source: 'brand',
      text: `The sponsor's featured product is ${sponsorProduct}.`,
    });
  }
  for (const product of input.catalogProducts ?? []) {
    const name = clean(product.name);
    for (const sentence of splitAtomicFacts(product.description ?? '')) {
      // Tie every sentence to its product so "It has 5000 mAh" stays attributable.
      candidates.push({
        source: 'catalog',
        text: name ? `${name}: ${sentence}.` : `${sentence}.`,
      });
    }
  }

  const seen = new Set<string>();
  const facts: QuizFact[] = [];
  for (const candidate of candidates) {
    const key = candidate.text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    facts.push({ ...candidate, id: `f${facts.length + 1}` });
    if (facts.length >= MAX_FACTS) break;
  }
  return facts;
}
