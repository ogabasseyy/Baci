import { randomUUID } from 'expo-crypto';
import {
  createNegotiationSessionId,
  uploadNegotiationEvidence,
} from './negotiation-evidence';

export interface NegotiationAttempt {
  key: string;
  id: string;
  session_id: string;
  evidence_url: string | null;
}

// Retain a completed upload across uncertain inserts, never across changed offers.
export async function prepareNegotiationAttempt(
  previous: NegotiationAttempt | null,
  payload: { merchant_id: string },
  link: string,
  file: string | null
): Promise<NegotiationAttempt> {
  const key = JSON.stringify([payload, link, link ? null : file]);
  if (previous?.key === key) return previous;
  return {
    key,
    id: randomUUID(),
    session_id: createNegotiationSessionId(),
    evidence_url:
      link ||
      (file
        ? await uploadNegotiationEvidence(file, payload.merchant_id)
        : null),
  };
}
