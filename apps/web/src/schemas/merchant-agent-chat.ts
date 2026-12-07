import { agentScreenContextSchema } from '@baci/shared/contracts';
import { z } from 'zod';

export const MAX_PARTS_PER_MESSAGE = 16;
export const MAX_TEXT_PART_CHARS = 8_000;
export const MAX_REASONING_PART_CHARS = 8_000;
export const MAX_TOTAL_TEXT_CHARS = 32_000;
export const MAX_FILE_PARTS_TOTAL = 1;
export const MAX_FILE_URL_CHARS = 2_200_000;

const ALLOWED_IMAGE_MEDIA_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
]);

export const textPartSchema = z.object({
  type: z.literal('text'),
  text: z.string().max(MAX_TEXT_PART_CHARS),
  state: z.enum(['streaming', 'done']).optional(),
});

export const filePartSchema = z.object({
  type: z.literal('file'),
  mediaType: z
    .string()
    .trim()
    .toLowerCase()
    .refine((value) => ALLOWED_IMAGE_MEDIA_TYPES.has(value), {
      message: 'Unsupported attachment mediaType',
    }),
  url: z
    .string()
    .min(1)
    .max(MAX_FILE_URL_CHARS)
    .refine(
      (value) =>
        value.startsWith('data:image/') || value.startsWith('https://'),
      { message: 'Unsupported attachment URL scheme' }
    ),
  filename: z.string().max(160).optional(),
});

export const reasoningPartSchema = z.object({
  type: z.literal('reasoning'),
  text: z.string().max(MAX_REASONING_PART_CHARS),
  state: z.enum(['streaming', 'done']).optional(),
});

export const stepStartPartSchema = z.object({
  type: z.literal('step-start'),
});

export const toolPartSchema = z.looseObject({
  type: z
    .string()
    .refine((t) => t === 'dynamic-tool' || t.startsWith('tool-'), {
      message: 'Unsupported message part type',
    }),
  toolCallId: z.string().min(1).max(128),
  state: z.string().min(1).max(64),
});

export const dataSpecPartSchema = z.looseObject({
  type: z.literal('data-spec'),
});

export const uiMessagePartSchema = z.union([
  textPartSchema,
  filePartSchema,
  reasoningPartSchema,
  stepStartPartSchema,
  toolPartSchema,
  dataSpecPartSchema,
]);

export const uiMessageSchema = z.object({
  id: z.string().min(1).max(128).optional(),
  role: z.enum(['system', 'user', 'assistant']),
  parts: z.array(uiMessagePartSchema).min(1).max(MAX_PARTS_PER_MESSAGE),
});

export const merchantAgentChatRequestSchema = z
  .object({
    messages: z.array(uiMessageSchema).min(1).max(32),
    screenContext: agentScreenContextSchema.optional(),
  })
  .superRefine((data, ctx) => {
    let totalTextChars = 0;
    let totalFileParts = 0;
    for (const message of data.messages) {
      for (const part of message.parts) {
        if (
          (part.type === 'text' || part.type === 'reasoning') &&
          typeof part.text === 'string'
        ) {
          totalTextChars += part.text.length;
        } else if (part.type === 'file') {
          totalFileParts += 1;
        }
      }
    }
    if (totalTextChars > MAX_TOTAL_TEXT_CHARS) {
      ctx.addIssue({
        code: 'custom',
        path: ['messages'],
        message: 'Total message text exceeds maximum allowed length',
      });
    }
    if (totalFileParts > MAX_FILE_PARTS_TOTAL) {
      ctx.addIssue({
        code: 'custom',
        path: ['messages'],
        message: 'At most one image attachment may be included per request',
      });
    }
  });
