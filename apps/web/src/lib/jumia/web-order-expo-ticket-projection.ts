import 'server-only';
import { Buffer } from 'node:buffer';
import { z } from 'zod';

export const MAX_JUMIA_EXPO_RECIPIENTS = 100;
const MAX_ERROR_MESSAGE_BYTES = 4096;

const ticket = z.discriminatedUnion('status', [
  z.strictObject({
    status: z.literal('ok'),
    // Opaque provider IDs, not UUIDs or registration tokens.
    id: z
      .string()
      .min(1)
      .max(128)
      .refine((value) => !/[^A-Za-z0-9._~:+/=-]/.test(value)),
  }),
  z.strictObject({
    status: z.literal('error'),
    message: z
      .string()
      .max(MAX_ERROR_MESSAGE_BYTES)
      .refine((value) => Buffer.byteLength(value) <= MAX_ERROR_MESSAGE_BYTES)
      .optional(),
    details: z.strictObject({ error: z.literal('DeviceNotRegistered') }),
  }),
]);

const ticketEnvelope = z.strictObject({
  data: z.union([ticket, z.array(ticket).max(MAX_JUMIA_EXPO_RECIPIENTS)]),
  errors: z.tuple([]).optional(),
});

/** A partial response is evidence of Expo ingress only, not delivery or retry authority. */
export function projectJumiaExpoTickets(
  body: unknown,
  {
    registrations,
    devices,
  }: { registrations: readonly string[]; devices: readonly string[] }
) {
  const parsed = ticketEnvelope.safeParse(body);
  if (!parsed.success) return null;
  const results = Array.isArray(parsed.data.data)
    ? parsed.data.data
    : [parsed.data.data];
  if (results.length !== registrations.length) return null;

  const accepted: Readonly<{ registrationId: string; ticketId: string }>[] = [];
  const rejected: string[] = [];
  const seen = new Set<string>();
  for (const [index, result] of results.entries()) {
    const registrationId = registrations[index];
    if (!registrationId) return null;
    if (result.status === 'error') {
      rejected.push(registrationId);
      continue;
    }

    const ticketId = result.id;
    // Even a bare or embedded token body can reconstruct a recipient token.
    if (
      seen.has(ticketId) ||
      devices.some((device) => ticketId.includes(device))
    )
      return null;
    seen.add(ticketId);
    accepted.push(Object.freeze({ registrationId, ticketId }));
  }
  if (accepted.length === 0)
    return rejected.length
      ? ({
          kind: 'expo-no-reachable-devices',
          rejectedRegistrationIds: Object.freeze(rejected),
        } as const)
      : null;
  const tickets = Object.freeze(accepted);
  return rejected.length
    ? ({
        kind: 'expo-partial',
        tickets,
        rejectedRegistrationIds: Object.freeze(rejected),
      } as const)
    : ({ kind: 'expo-accepted', tickets } as const);
}
