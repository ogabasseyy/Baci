import { z } from 'zod';
import {
  brilStashImageUrlKey,
  parseBrilStashHttpsUrl,
} from '../lib/brilstash/parse-https-url';

const httpsUrl = z
  .string()
  .refine((value) => parseBrilStashHttpsUrl(value) !== null);
const plainText = z
  .string()
  .min(1)
  .refine((value) => value === value.trim() && !/[<>\p{Cc}]/u.test(value));
export const brilstashPriceSchema = z
  .number()
  .min(0.01)
  .max(Number.MAX_SAFE_INTEGER);

export const brilstashProductSchema = z.strictObject({
  external_id: plainText,
  product_url: httpsUrl,
  title: plainText,
  description: plainText.optional(),
  category: plainText,
  price_naira: brilstashPriceSchema,
  stock_quantity: z.int().nonnegative(),
  images: z
    .array(
      z.strictObject({
        url: z.string().refine((url) => brilStashImageUrlKey(url) !== null),
      })
    )
    .min(1)
    .max(10),
  brand: plainText.optional(),
});

export const brilStashApprovedPayloadSchema = z.array(brilstashProductSchema);
export const brilStashCandidateResponseSchema = z.object({
  payload: z.array(z.unknown()),
});

export type BrilStashProduct = z.infer<typeof brilstashProductSchema>;

// The approved snapshot stores URL objects. Yield reads ordered URL strings.
// Yield groups phones and tablets together. Preserve the approved internal
// category and project it only at the partner boundary.
export function toBrilStashFeedItem({ images, ...item }: BrilStashProduct) {
  return {
    ...item,
    category: item.category === 'Phones' ? 'Phones & Tablets' : item.category,
    image_urls: images.map(({ url }) => url),
  };
}

export const brilStashFeedResponseSchema = z.array(
  brilstashProductSchema
    .omit({ images: true })
    .extend({
      image_urls: z
        .array(z.string())
        .min(1)
        .max(10)
        .refine(
          (urls) =>
            new Set(urls.map((url) => brilStashImageUrlKey(url))).size ===
            urls.length
        ),
    })
    .transform(({ image_urls, ...item }) => ({
      ...item,
      images: image_urls.map((url) => ({ url })),
    }))
    .pipe(brilstashProductSchema)
);
