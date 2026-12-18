import 'server-only';

import {
  getEkaetteManufacturerDomain,
  isEkaetteManufacturerHost,
} from '@baci/shared/storefront';
import { generateText } from 'ai';
import { z } from 'zod';
import type { ChatProductResult } from '@/ai/chat-product-result';
import {
  buildOgabasseyOpenAIProviderOptions,
  createOgabasseyOpenAIProvider,
} from '@/app/api/chat/ogabassey-model-providers';
import type {
  ChatAutoReply,
  ekaetteSpecTopics,
} from '@/schemas/chat-auto-reply';
import type { ShoppingPlan } from '@/schemas/ekaette-shopping-plan';
import { technicalResearchBrief } from './technical-research-brief';

const MODEL_QUALIFIER =
  /^(?: pro| max| plus| ultra| mini| se| lite| fe| air)\b/;

const completedWebSearchBodySchema = z.object({
  status: z.literal('completed'),
  output: z.array(
    z.object({
      type: z.string(),
      status: z.string().optional(),
    })
  ),
});

export interface EkaetteProductSpecResult {
  productName: string;
  productSlug?: string;
  topic: (typeof ekaetteSpecTopics)[number];
  summary: string;
  source: string;
}

const SPEC_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const SPEC_CACHE_LIMIT = 256;
const verifiedSpecCache = new Map<
  string,
  { spec: EkaetteProductSpecResult; expiresAt: number }
>();

function normalizedWords(text: string) {
  return ` ${text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()} `;
}

function isNamedModel(product: ChatProductResult, words: string) {
  if (!product.slug) return false;
  const name = normalizedWords(product.slug);
  const index = words.indexOf(name);
  return (
    index >= 0 && !MODEL_QUALIFIER.test(words.slice(index + name.length - 1))
  );
}

export function findNamedEkaetteProduct(
  question: string,
  products: readonly ChatProductResult[]
) {
  const words = normalizedWords(question);
  const matches = products.filter((product) => isNamedModel(product, words));
  return matches.length === 1 ? matches[0] : undefined;
}

function sourceUrl(raw: string, domain: string) {
  const url = URL.parse(raw);
  if (
    url?.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    !isEkaetteManufacturerHost(url.hostname, domain)
  )
    return null;
  url.search = '';
  url.hash = '';
  return url.href.length <= 240 ? url.href : null;
}

function hasCompletedWebSearchCall(rawBody: unknown): boolean {
  const parsed = completedWebSearchBodySchema.safeParse(rawBody);
  if (!parsed.success) return false;
  return parsed.data.output.some(
    (item) => item.type === 'web_search_call' && item.status === 'completed'
  );
}

export async function researchEkaetteProductSpecs(input: {
  focus?: ShoppingPlan['researchFocus'];
  cacheOnly?: boolean;
  model: string;
  topic: (typeof ekaetteSpecTopics)[number];
  product: ChatProductResult;
  abortSignal?: AbortSignal;
}): Promise<EkaetteProductSpecResult | null> {
  const { product, topic } = input;
  const domain = getEkaetteManufacturerDomain(product.brand);
  if (
    !domain ||
    input.abortSignal?.aborted ||
    !/^[\p{L}\p{N} .(),+"'&/-]{1,100}$/u.test(product.name)
  ) {
    return null;
  }

  // Cache public manufacturer facts only. Listing prices and stock are
  // verified separately on every shopping turn.
  const cacheKey = JSON.stringify([
    domain,
    product.name,
    product.slug,
    topic,
    input.focus,
    input.model,
  ]);
  const cached = verifiedSpecCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.spec;
  verifiedSpecCache.delete(cacheKey);
  if (input.cacheOnly) return null;
  const openai = createOgabasseyOpenAIProvider();
  if (!openai) return null;

  try {
    const timeoutSignal = AbortSignal.timeout(9_000);
    const abortSignal = input.abortSignal
      ? AbortSignal.any([input.abortSignal, timeoutSignal])
      : timeoutSignal;

    // Send only a public catalog label and a fixed topic for technical questions.
    const result = await generateText({
      model: openai.responses(input.model),
      prompt: `Using only official manufacturer documentation, explain ${technicalResearchBrief(topic, input.focus)} for the exact product ${JSON.stringify(product.name)} in plain text, at most 40 words. Lead with the most relevant verified fact and its practical effect. Mention a limitation only if it changes the advice. No lists, Markdown emphasis, em dashes or specification dumps. Cite the manufacturer. The listing’s condition is irrelevant to technical specifications. Answer only the technical question. Omit all shopping terms, price, availability, payment, warranty, and delivery. If the source does not confirm the exact model, say so.`,
      tools: {
        web_search: openai.tools.webSearch({
          filters: { allowedDomains: [domain] },
          searchContextSize: 'low',
        }),
      },
      toolChoice: 'required',
      maxOutputTokens: 260,
      maxRetries: 0,
      abortSignal,
      providerOptions: {
        openai: buildOgabasseyOpenAIProviderOptions({
          maxToolCalls: 1,
          promptCacheKey: 'ekaette:product-research:v1',
        }),
      },
    });

    if (!hasCompletedWebSearchCall(result.response?.body)) {
      return null;
    }

    const source = result.sources
      .filter(
        (item): item is Extract<typeof item, { sourceType: 'url' }> =>
          item.type === 'source' && item.sourceType === 'url'
      )
      .map((item) => sourceUrl(item.url, domain))
      .find(Boolean);

    const summary = result.text
      .replace(
        /\(\[.*?\]\(https?:\/\/[^)]+\)\)|\[.*?\]\(https?:\/\/[^)]+\)|https?:\/\/\S+/gu,
        ''
      )
      .replaceAll('**', '')
      .replace(/\s+/gu, ' ')
      .trim();

    if (!source || !summary || summary.length > 700) return null;

    const spec = {
      productName: product.name,
      ...(product.slug ? { productSlug: product.slug } : {}),
      topic,
      summary,
      source,
    };
    if (verifiedSpecCache.size >= SPEC_CACHE_LIMIT) {
      const oldest = verifiedSpecCache.keys().next().value;
      if (oldest !== undefined) verifiedSpecCache.delete(oldest);
    }
    verifiedSpecCache.set(cacheKey, {
      spec,
      expiresAt: Date.now() + SPEC_CACHE_TTL_MS,
    });
    return spec;
  } catch {
    return null;
  }
}

export async function researchEkaetteProduct(input: {
  model: string;
  topic: (typeof ekaetteSpecTopics)[number];
  product: ChatProductResult;
  abortSignal?: AbortSignal;
}): Promise<ChatAutoReply | null> {
  const spec = await researchEkaetteProductSpecs(input);
  if (!spec) return null;
  return {
    reply: `${spec.summary}\nSource: ${spec.source}`,
    confidence: 0.9,
    needsHuman: false,
    intent: 'details',
  };
}
