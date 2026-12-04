import { z } from 'zod';

const sourceSchema = z.object({
  confirmedAtMs: z.number().int().positive(),
  cancelled: z.boolean(),
  admissionClosed: z.boolean(),
  revokedTesterKeys: z.array(z.string()),
  blockedCustomerKeys: z.array(z.string()),
  deletedCustomerIds: z.array(z.string()),
  disqualifiedAttemptIds: z.array(z.string()),
  suppressedAttemptIds: z.array(z.string()),
});
export type SourceControl = z.infer<typeof sourceSchema>;
export async function readSourceControl(
  env: {
    SUPABASE_URL?: string;
    SUPABASE_ANON_KEY?: string;
    QUIZ_BATCH_WORKER_JWT?: string;
  },
  eventId: string,
  fetchImpl: typeof fetch = fetch
) {
  if (!env.SUPABASE_URL?.startsWith('https://') || !env.QUIZ_BATCH_WORKER_JWT)
    throw new Error('Quiz control source unconfigured');
  const response = await fetchImpl(
    new URL('/rest/v1/rpc/read_quiz_edge_source_control_v2', env.SUPABASE_URL),
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${env.QUIZ_BATCH_WORKER_JWT}`,
        apikey: env.SUPABASE_ANON_KEY ?? env.QUIZ_BATCH_WORKER_JWT,
      },
      body: JSON.stringify({ p_event_id: eventId }),
      signal: AbortSignal.timeout(3500),
    }
  );
  if (!response.ok) throw new Error('Quiz control source unavailable');
  return sourceSchema.parse(await response.json());
}
