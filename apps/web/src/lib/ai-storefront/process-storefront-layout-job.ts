import type { SupabaseClient } from '@supabase/supabase-js';
import {
  getAiStorefrontDesignRationale,
  normalizeAiStorefrontLayout,
} from '@/lib/ai-storefront/normalize-ai-storefront-layout';
import { generateStorefrontLayoutWithOllama } from '@/lib/ai-storefront/ollama-storefront-client';
import type { StorefrontLayoutJobInput } from '@/schemas/ai-jobs';
import { storedStorefrontLayoutJobInputSchema } from '@/schemas/ai-jobs';
import {
  type BuilderConfigInput,
  builderConfigSchema,
} from '@/schemas/builder';

export interface ProcessStorefrontLayoutJobArgs {
  supabase: SupabaseClient;
  jobId: string;
  merchantId: string;
  input: StorefrontLayoutJobInput;
}

export function processStorefrontLayoutJob({
  supabase,
  merchantId,
  input,
  jobId,
}: Omit<ProcessStorefrontLayoutJobArgs, 'input'> & {
  input: StorefrontLayoutJobInput & { starterConfig: unknown };
}) {
  const { starterConfig, ...semantic } =
    storedStorefrontLayoutJobInputSchema.parse(input);
  return processStorefrontLayoutSnapshot({
    supabase,
    merchantId,
    jobId,
    input: semantic,
    starterSnapshot: {
      config: starterConfig,
      updatedAt: semantic.createdPageConfigUpdatedAt,
    },
  });
}

/** Uses only the starter captured by a normal-client enqueue transaction.
 * The caller must load this from the already owner-protected ai_jobs row.
 * It grants the worker no access to builder_page_drafts.
 */
export async function processStorefrontLayoutSnapshot({
  supabase,
  merchantId,
  input,
  starterSnapshot,
}: ProcessStorefrontLayoutJobArgs & {
  starterSnapshot: { config: unknown; updatedAt: string | null };
}) {
  const parsedStarter = builderConfigSchema.safeParse(starterSnapshot.config);
  if (!parsedStarter.success) {
    throw new Error('Starter page config failed validation');
  }

  const { count: productCount, error: productCountError } = await supabase
    .from('products')
    .select('id', { count: 'exact', head: true })
    .eq('merchant_id', merchantId)
    .eq('status', 'active');

  if (productCountError) {
    throw new Error(
      `Failed to load active product count: ${productCountError.message}`
    );
  }

  const layout = await generateStorefrontLayoutWithOllama({
    businessName: input.businessName,
    businessType: input.businessType,
    brandColors: input.brandColors,
    productCount: productCount ?? 0,
  });

  const generatedConfig: BuilderConfigInput = normalizeAiStorefrontLayout({
    businessName: input.businessName,
    layout,
    starterConfig: parsedStarter.data,
  });

  const parsedGenerated = builderConfigSchema.safeParse(generatedConfig);
  if (!parsedGenerated.success) {
    throw new Error('Generated page config failed validation');
  }

  return {
    generatedConfig: parsedGenerated.data,
    designRationale: getAiStorefrontDesignRationale(layout),
    pageSlug: input.pageSlug,
    generatedAgainstUpdatedAt: starterSnapshot.updatedAt,
    applied: false,
    skippedAutoApplyReason:
      starterSnapshot.updatedAt !== input.createdPageConfigUpdatedAt
        ? 'page_config_changed_after_job_created'
        : null,
  };
}
