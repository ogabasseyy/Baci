import { z } from 'zod';
import { JumiaProductSchema, JumiaVariationSchema } from './catalog';

export const JUMIA_HISTORY_MAX_ROWS = 1_000;
const MAX_IDENTITY_LENGTH = 512;

export const JumiaHistoryExactTextSchema = z
  .string()
  .refine(
    (value) =>
      value.length <= MAX_IDENTITY_LENGTH &&
      value.isWellFormed() &&
      value.trim().length > 0 &&
      !value.includes('\0')
  );
export const JumiaHistoryCountrySchema = z
  .string()
  .length(2)
  .regex(/^[A-Z]{2}$/);

export const JumiaHistoryLifecycleScopeSchema = z.strictObject({
  productId: JumiaProductSchema.shape.id,
  shopId: JumiaProductSchema.shape.shop.shape.id,
  variationId: JumiaVariationSchema.shape.id,
  sellerSku: JumiaHistoryExactTextSchema,
  businessClientCode: JumiaHistoryExactTextSchema,
  countryCode: JumiaHistoryCountrySchema,
});

const ClientSchema = JumiaVariationSchema.shape.businessClients.element;
export const JumiaHistoryQcSchema = z.enum([
  'approved',
  'pending',
  'rejected',
  'not-ready-to-qc',
  'unknown',
]);

// Keep only display-safe lifecycle fields and the identities needed to detect
// ambiguity. Never save raw provider text, metadata or images in a checkpoint.
const ClientSnapshotSchema = z.strictObject({
  code: JumiaHistoryExactTextSchema,
  countryCode: JumiaHistoryCountrySchema,
  status: ClientSchema.shape.status,
  visible: ClientSchema.shape.visible,
  qc: JumiaHistoryQcSchema,
});
const VariationSnapshotSchema = z.strictObject({
  id: JumiaVariationSchema.shape.id,
  sellerSku: JumiaHistoryExactTextSchema,
  businessClients: z.array(ClientSnapshotSchema),
});
export const JumiaHistoryProductSnapshotSchema = z.strictObject({
  id: JumiaProductSchema.shape.id,
  shop: JumiaProductSchema.shape.shop.strict(),
  variations: z.array(VariationSnapshotSchema),
});

export type JumiaHistoryLifecycleScope = z.output<
  typeof JumiaHistoryLifecycleScopeSchema
>;
export type JumiaHistoryProductSnapshot = z.output<
  typeof JumiaHistoryProductSnapshotSchema
>;
export type JumiaHistoryQc = z.output<typeof JumiaHistoryQcSchema>;
