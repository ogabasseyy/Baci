import type { AppCheckJtiDO } from './app-check-jti';
import { QuizRoomError } from './contracts';
import type { CustomerAdmissionDO } from './customer-admission';
import type { DeviceCapDO } from './device-cap';
import type { EmailAdmissionDO } from './email-admission';
import type { RoomSlotDO } from './room-slot';
import type { SlotAllocatorDO } from './slot-allocator';

export interface AdmissionBindings {
  CUSTOMER_ADMISSION: DurableObjectNamespace<CustomerAdmissionDO>;
  EMAIL_ADMISSION: DurableObjectNamespace<EmailAdmissionDO>;
  DEVICE_CAP: DurableObjectNamespace<DeviceCapDO>;
  APP_CHECK_JTI: DurableObjectNamespace<AppCheckJtiDO>;
  ROOM_SLOT: DurableObjectNamespace<RoomSlotDO>;
  SLOT_ALLOCATOR: DurableObjectNamespace<SlotAllocatorDO>;
}
export interface AdmissionInput {
  eventId: string;
  eventEndsAtMs: number;
  customerId: string;
  emailHash: string;
  deviceHash: string;
  roomId: string;
  jti: string;
  maxEntrants: number | null;
  deviceCap: number;
  jtiExpiresAtMs: number;
}
export type AdmissionReply =
  | { admissionId: string; roomId: string; reused: boolean }
  | { code: string; status: number };
export async function admitEdgeCustomer(
  env: AdmissionBindings,
  input: AdmissionInput
) {
  if (
    !input.jti ||
    !Number.isSafeInteger(input.jtiExpiresAtMs) ||
    input.jtiExpiresAtMs <= Date.now()
  )
    throw new QuizRoomError(
      'QUIZ_APP_CHECK_INVALID',
      'Invalid App Check token',
      401
    );
  if (
    !input.eventId ||
    !Number.isSafeInteger(input.eventEndsAtMs) ||
    !input.customerId ||
    !input.emailHash ||
    !input.deviceHash ||
    !input.roomId ||
    !Number.isSafeInteger(input.deviceCap) ||
    input.deviceCap < 1 ||
    (input.maxEntrants !== null &&
      (!Number.isSafeInteger(input.maxEntrants) || input.maxEntrants < 0))
  )
    throw new QuizRoomError(
      'QUIZ_ADMISSION_UNAVAILABLE',
      'Invalid admission configuration',
      503
    );
  if (input.eventEndsAtMs <= Date.now())
    throw new QuizRoomError('QUIZ_EVENT_CLOSED', 'Quiz event unavailable', 409);
  const reply = await env.CUSTOMER_ADMISSION.getByName(
    JSON.stringify([input.eventId, input.customerId])
  ).admit(input);
  if ('code' in reply)
    throw new QuizRoomError(
      reply.code,
      'Quiz admission unavailable',
      reply.status
    );
  return reply;
}
