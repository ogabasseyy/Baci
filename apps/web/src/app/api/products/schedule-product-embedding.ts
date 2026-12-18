import type { SupabaseClient } from '@supabase/supabase-js';
import { getProductEmbeddingText } from '@/lib/embeddings';

const EMBEDDING_GENERATION_TIMEOUT_MS = 10_000;

export function scheduleProductEmbedding({
  brand,
  category,
  description,
  name,
  productId,
  supabase,
}: {
  brand?: string;
  category?: string;
  description: string;
  name: string;
  productId: string;
  supabase: SupabaseClient;
}) {
  const embeddingAbortController = new AbortController();
  const embeddingTimeout = setTimeout(
    () => embeddingAbortController.abort(),
    EMBEDDING_GENERATION_TIMEOUT_MS
  );
  const embeddingText = getProductEmbeddingText({
    name,
    description,
    brand,
    category_name: category,
  });
  void supabase.functions
    .invoke('generate-embedding', {
      body: {
        id: productId,
        text: embeddingText,
        type: 'product',
      },
      signal: embeddingAbortController.signal,
    })
    .then(({ error }) => {
      if (error) console.error('Failed to generate product embedding:', error);
    })
    .catch((error) =>
      console.error('Failed to generate product embedding:', error)
    )
    .finally(() => clearTimeout(embeddingTimeout));
}
