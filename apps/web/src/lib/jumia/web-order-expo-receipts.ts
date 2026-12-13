import 'server-only';
import { Buffer } from 'node:buffer';
import { parseBoundedUniqueJumiaJson } from './jumia-bounded-unique-json';
import { createJumiaDeadlineClock } from './jumia-deadline-clock';
import {
  discardJumiaPreflightBody,
  readBoundedJumiaPreflightText,
} from './jumia-preflight-bounded-json';
import { sendJumiaSingleHttpsAttempt } from './jumia-single-https-attempt';
import { MAX_JUMIA_EXPO_RECIPIENTS } from './web-order-expo-ticket-projection';

type Outcome = 'ok' | 'DeviceNotRegistered';
const EXPO_RECEIPTS_URL = 'https://exp.host/--/api/v2/push/getReceipts';
const MAX_ATTEMPT_MS = 15_000;
const MAX_ERROR_MESSAGE_BYTES = 4096;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function outcome(value: unknown): Outcome | null {
  if (!record(value)) return null;
  const { status, details, message } = value;
  if (
    Object.keys(value).some(
      (key) => !['status', 'details', 'message', '__debug'].includes(key)
    )
  )
    return null;
  // Expo may attach opaque provider diagnostics. Never return them, or
  // interpret conflicting status/error fields as evidence of handoff.
  if (
    details !== undefined &&
    (!record(details) ||
      'status' in details ||
      'errors' in details ||
      ('expoPushToken' in details && typeof details.expoPushToken !== 'string'))
  )
    return null;
  if (
    status === 'ok' &&
    message === undefined &&
    (!details || !('error' in details))
  )
    return 'ok';
  if (
    status === 'error' &&
    details?.error === 'DeviceNotRegistered' &&
    (message === undefined ||
      (typeof message === 'string' &&
        Buffer.byteLength(message) <= MAX_ERROR_MESSAGE_BYTES))
  )
    return 'DeviceNotRegistered';
  return null;
}

function projectReceipts(
  body: unknown,
  positions: readonly (string | null)[],
  count: number
) {
  if (
    !record(body) ||
    !record(body.data) ||
    Object.keys(body).some((key) => key !== 'data' && key !== 'errors') ||
    (body.errors !== undefined &&
      (!Array.isArray(body.errors) || body.errors.length !== 0)) ||
    Object.keys(body.data).length !== count
  )
    return null;
  const results: Outcome[] = [];
  for (const id of positions) {
    if (id === null) {
      results.push('DeviceNotRegistered');
      continue;
    }
    if (!Object.hasOwn(body.data, id)) return null;
    const result = outcome(body.data[id]);
    if (!result) return null;
    results.push(result);
  }
  return Object.freeze(results);
}

function isCompleteResponseCandidate(response: Response) {
  const encoding = response.headers.get('content-encoding');
  const length = response.headers.get('content-length');
  return (
    response.status === 200 &&
    !response.redirected &&
    response.url === EXPO_RECEIPTS_URL &&
    !response.headers.has('content-range') &&
    (encoding === null || encoding.toLowerCase() === 'identity') &&
    (length === null || /^\d+$/.test(length)) &&
    response.headers
      .get('content-type')
      ?.split(';')[0]
      ?.trim()
      .toLowerCase() === 'application/json'
  );
}

/** A null position is a prior negative ticket, never an omitted receipt.
 * A complete result proves provider handoff or rejection, not device delivery. */
export async function readJumiaExpoReceipts(
  ticketIds: readonly (string | null)[],
  signal: AbortSignal,
  accessToken?: string
): Promise<readonly Outcome[] | null> {
  try {
    if (
      !Array.isArray(ticketIds) ||
      ticketIds.length < 1 ||
      ticketIds.length > MAX_JUMIA_EXPO_RECIPIENTS ||
      signal.aborted ||
      (accessToken !== undefined &&
        (typeof accessToken !== 'string' ||
          accessToken.trim() !== accessToken ||
          !/^[\w.~+/-]+=*$/.test(accessToken)))
    )
      return null;
    const positions = [...ticketIds];
    const ids = new Set<string>();
    for (const id of positions) {
      if (id === null) continue;
      if (
        typeof id !== 'string' ||
        !id.length ||
        id.length > 128 ||
        /[^A-Za-z0-9._~:+/=-]/.test(id) ||
        ids.has(id) ||
        (accessToken && id.includes(accessToken))
      )
        return null;
      ids.add(id);
    }
    if (!ids.size) return null;
    const now = createJumiaDeadlineClock();
    const expiresAt = now() + MAX_ATTEMPT_MS;
    const attempt = AbortSignal.any([
      signal,
      AbortSignal.timeout(MAX_ATTEMPT_MS),
    ]);
    const remaining = () =>
      attempt.aborted ? 0 : Math.max(0, expiresAt - now());
    if (!remaining()) return null;
    const response = await sendJumiaSingleHttpsAttempt(EXPO_RECEIPTS_URL, {
      method: 'POST',
      redirect: 'error',
      cache: 'no-store',
      signal: attempt,
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
      },
      body: JSON.stringify({ ids: [...ids] }),
    });
    if (!remaining() || !isCompleteResponseCandidate(response)) {
      discardJumiaPreflightBody(response.body);
      return null;
    }
    const raw = await readBoundedJumiaPreflightText(
      response,
      attempt,
      remaining
    );
    if (raw.kind !== 'read' || !remaining()) return null;
    const length = response.headers.get('content-length');
    if (length !== null && Number(length) !== Buffer.byteLength(raw.text))
      return null;
    const decoded = parseBoundedUniqueJumiaJson(raw.text);
    if (!decoded || !remaining()) return null;
    const results = projectReceipts(decoded.body, positions, ids.size);
    return remaining() ? results : null;
  } catch {
    return null;
  }
}
