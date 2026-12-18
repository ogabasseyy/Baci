import { z } from 'zod';
import { experienceSourcePathSchema } from './experience-manifest';
import { experienceDigest } from './experience-upload';

const revision = z.object({
  merchantId: z.uuid(),
  page: z
    .string()
    .regex(
      /^\/(?:products\/\[handle\]|collections\/\[handle\]|pages\/[a-z0-9-]{1,55})?$/
    )
    .optional(),
  version: z.int().positive(),
});
export const mobileHeadline = z
  .string()
  .trim()
  .min(1)
  .max(180)
  .regex(/^[^<>{}\r\n]+$/);
const title = mobileHeadline;
export const mobileDesign = z
  .strictObject({
    sections: z
      .array(z.strictObject({ title: title.max(60), body: title.max(180) }))
      .max(4)
      .optional(),
    layout: z.enum(['original', 'gallery', 'editorial']),
    accent: z
      .string()
      .regex(/^#[a-fA-F0-9]{6}$/)
      .nullable(),
    image: z.enum(['none', 'waves', 'sun', 'upload']),
    assetId: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    note: z
      .string()
      .max(90)
      .regex(/^[^<>{}\r\n]*$/),
    placement: z.enum(['top', 'bottom']),
  })
  .refine((d) => d.image !== 'upload' || !!d.assetId, {
    path: ['assetId'],
    message: 'Choose an uploaded banner.',
  });
export type MobileDesign = z.infer<typeof mobileDesign>;
export const mobilePages = z.strictObject({
  separateHome: z.literal(true).optional(),
  original: experienceSourcePathSchema.regex(/\.[jt]sx?$/),
  pages: z.record(
    z
      .string()
      .regex(
        /^\/(?:products\/\[handle\]|collections\/\[handle\]|pages\/[a-z0-9-]{1,55})$/
      ),
    z.strictObject({
      title,
      design: mobileDesign.nullable(),
      existing: z.boolean(),
      story: z.literal(true).optional(),
      hideHeading: z.literal(true).optional(),
    })
  ),
});
export const mobileDraftInput = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('upload'),
    merchantId: z.uuid(),
    bytes: z.base64().min(1).max(2800000),
    target: z.enum(['template', 'custom']),
  }),
  z.strictObject({
    ...revision.shape,
    action: z.literal('rewrite'),
    title,
    prompt: z.string().trim().min(1).max(1200),
  }),
  z.strictObject({ action: z.literal('inspect'), merchantId: z.uuid() }),
  z.strictObject({
    ...revision.shape,
    design: mobileDesign.nullable().optional(),
    action: z.literal('preview'),
    title: title.optional(),
  }),
  z
    .strictObject({
      ...revision.shape,
      design: mobileDesign.nullable().optional(),
      action: z.literal('save'),
      baseDigest: experienceDigest.optional(),
      title: title.optional(),
      requestId: z.uuid(),
    })
    .refine((v) => v.title !== undefined || v.design !== undefined),
]);
