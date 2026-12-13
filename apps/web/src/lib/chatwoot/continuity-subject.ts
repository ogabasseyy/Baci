import 'server-only';
import { createHmac } from 'node:crypto';
import { keyFor } from './continuity-key';
import { pilotAllows } from './continuity-pilot-allows';

/** Only called with the server authenticated user. Never use profile or contact attributes. */
export function continuitySubject(
  store: string,
  user: { phone?: string; phone_confirmed_at?: string | null }
) {
  const key = keyFor(store);
  if (
    !key ||
    !user.phone_confirmed_at ||
    !user.phone ||
    !/^\+?[1-9]\d{7,14}$/.test(user.phone)
  )
    return;
  const phone = `+${user.phone.replace(/^\+/, '')}`;
  const subject = createHmac('sha256', key)
    .update(`customer:v1:${store}:${phone}`)
    .digest('hex');
  return pilotAllows(store, subject) ? subject : undefined;
}
