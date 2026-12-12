import { logger } from '@/lib/logger';
import {
  buildQuizFacts,
  type QuizProductContext,
} from '@/lib/quiz/quiz-generation-facts';
import type { MerchantQuizGenerationInput } from '@/schemas/quiz';
import type { QuizSupabaseClient } from './quiz-generate-helpers';

const CATALOG_COLUMNS = 'id, name, description';

interface CatalogFactRow {
  description: string | null;
  id: string;
  name: string | null;
}

async function readCatalogRow(
  supabase: QuizSupabaseClient,
  merchantId: string,
  column: 'id' | 'slug',
  value: string
): Promise<CatalogFactRow | null> {
  const { data, error } = await supabase
    .from('products')
    .select(CATALOG_COLUMNS)
    .eq(column, value)
    .eq('merchant_id', merchantId)
    .eq('status', 'active')
    .maybeSingle();
  if (error) {
    // Facts are an enrichment; generation must not fail because of them.
    logger.warn({
      event: 'quiz_question_generation',
      message: 'Quiz fact catalog lookup failed',
    });
    return null;
  }
  return (data as CatalogFactRow | null) ?? null;
}

/**
 * Builds the grounded fact list for the generator from merchant-supplied study
 * notes, sponsor branding, and the merchant's own catalog records (prize and
 * sponsor product). Reads run under the caller's RLS-scoped client.
 */
export async function resolveQuizProductContext(
  supabase: QuizSupabaseClient,
  merchantId: string,
  input: MerchantQuizGenerationInput,
  prize: { name: string; productId: string }
): Promise<QuizProductContext | undefined> {
  const [prizeRow, sponsorRow] = await Promise.all([
    readCatalogRow(supabase, merchantId, 'id', prize.productId),
    input.sponsorProductSlug
      ? readCatalogRow(supabase, merchantId, 'slug', input.sponsorProductSlug)
      : Promise.resolve(null),
  ]);

  const facts = buildQuizFacts({
    catalogProducts: [sponsorRow, prizeRow].flatMap((row) =>
      row ? [{ description: row.description, name: row.name }] : []
    ),
    prizeName: prize.name,
    sponsorName: input.sponsorName,
    sponsorProductName: sponsorRow?.name,
    sponsorTagline: input.sponsorTagline,
    ...(input.studyNotes ? { studyNotes: input.studyNotes } : {}),
  });
  return facts.length > 0 ? { facts } : undefined;
}
