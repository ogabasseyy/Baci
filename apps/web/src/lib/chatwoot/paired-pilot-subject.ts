import 'server-only';
import { createHmac } from 'node:crypto';
import { keyFor } from './continuity-key';
import { pilotAllows } from './continuity-pilot-allows';

/**
 * A temporary, operator-attested pairing for an email-only shopper. Issue only
 * after independent proof in the signed-in browser and from the inbound line.
 * The proof stays on the server. Never fall back to a checkout phone.
 */
export function pairedPilotSubject(
  store: string,
  user: {
    id: string;
    email_confirmed_at?: string | null;
    phone_confirmed_at?: string | null;
  },
  customerId: string
) {
  const key = keyFor(store);
  if (
    !key ||
    !user.email_confirmed_at ||
    user.phone_confirmed_at ||
    !user.id ||
    !customerId
  )
    return;
  try {
    const { subject, expires, proof } = JSON.parse(
      process.env.EKAETTE_CONTINUITY_PILOTS || '{}'
    )[store];
    if (
      typeof subject !== 'string' ||
      !/^[a-f0-9]{64}$/.test(subject) ||
      !pilotAllows(store, subject) ||
      expires > Date.now() / 1000 + 3600
    )
      return;
    const expected = createHmac('sha256', key)
      .update(
        JSON.stringify([
          'paired:v1',
          store,
          user.id,
          customerId,
          subject,
          expires,
        ])
      )
      .digest('hex');
    return proof === expected ? subject : undefined;
  } catch {
    return;
  }
}
