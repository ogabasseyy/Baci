import { quizTimerModeSchema } from '@baci/shared/schemas';
import { z } from 'zod';

const edgeVariantSchema = z.object({
  id: z.string().min(1),
  slotId: z.string().min(1),
  prompt: z.string().min(1),
  options: z.array(
    z.object({ id: z.string().min(1), label: z.string().min(1) })
  ),
  answerKeyHash: z.string().min(1),
  active: z.boolean(),
});

export const quizEdgeProvisionPayloadSchema = z.object({
  immediateLaunchToken: z.uuid().optional(),
  roomIds: z.array(z.string().min(1)).min(1).max(256),
  config: z.object({
    eventId: z.string().min(1),
    merchantId: z.string().min(1),
    mode: z.enum(['test', 'live']),
    contractVersion: z.literal(2),
    admissionSettlementVersion: z
      .enum(['v1_pg_admissions', 'v2_edge_manifest'])
      .optional(),
    edgeAdmissionEnabled: z.boolean().optional(),
    expectedRoomIds: z.array(z.string().min(1)).min(1).max(256).optional(),
    deviceCap: z.number().int().positive().optional(),
    maxEntrants: z.number().int().positive().nullable().optional(),
    rulesVersion: z.string().min(1),
    questionCount: z.number().int().positive(),
    timePerQuestionSeconds: z.number().int().positive(),
    timerMode: quizTimerModeSchema.optional(),
    maxAttempts: z.number().int().positive(),
    startsAtMs: z.number().int().min(-8.64e15).max(8.64e15),
    endsAtMs: z.number().int().min(-8.64e15).max(8.64e15),
    status: z.enum([
      'draft',
      'scheduled',
      'active',
      'finalizing',
      'completed',
      'cancelled',
    ]),
    slots: z
      .array(
        z.object({
          id: z.string().min(1),
          slotIndex: z.number().int().positive(),
          active: z.boolean(),
          variants: z.array(edgeVariantSchema).min(1),
        })
      )
      .min(1),
  }),
});
