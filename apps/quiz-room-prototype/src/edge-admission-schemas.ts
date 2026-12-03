import { z } from 'zod';

const hex64 = z
  .string()
  .trim()
  .regex(/^[0-9a-f]{64}$/i);

export const edgeAdmissionSyncBodySchema = z.object({
  eventId: z.string().trim().uuid(),
  merchantId: z.string().trim().uuid(),
  customerId: z.string().trim().min(1).max(128),
  userId: z.string().trim().min(1).max(128),
  admissionId: z.string().trim().uuid().optional(),
  deviceHash: hex64,
  checkInRequestId: z.string().trim().uuid(),
  normalizedEmailHash: hex64.optional(),
  clearEmailHash: hex64.optional(),
  retentionExpiresAtMs: z.number().finite().positive().optional(),
  provisional: z.boolean().optional(),
});

export const edgeAdmissionReleaseBodySchema = z.object({
  action: z.literal('release'),
  eventId: z.string().trim().uuid(),
  customerId: z.string().trim().min(1).max(128),
  checkInRequestId: z.string().trim().uuid(),
  rootCheckInRequestId: z.string().trim().uuid().optional(),
  deviceHash: hex64.optional(),
  normalizedEmailHash: hex64.optional(),
});

export const edgeAdmissionFinalizeBodySchema = z.object({
  action: z.literal('finalize'),
  eventId: z.string().trim().uuid(),
  customerId: z.string().trim().min(1).max(128),
  checkInRequestId: z.string().trim().uuid(),
  admissionId: z.string().trim().uuid().optional(),
  deviceHash: hex64.optional(),
  retentionExpiresAtMs: z.number().finite().positive(),
});
