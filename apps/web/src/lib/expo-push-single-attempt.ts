import 'server-only';
import { Buffer } from 'node:buffer';
import type { IncomingMessage } from 'node:http';
import { request } from 'node:https';
import type { ExpoPushMessage } from 'expo-server-sdk';
import { parseBoundedUniqueJumiaJson } from './jumia/jumia-bounded-unique-json';

const EXPO_SEND_URL = 'https://exp.host/--/api/v2/push/send';
const MAX_POST_BYTES = 512 * 1024;
const MAX_REPLY_BYTES = 256 * 1024;
const DEADLINE_MS = 15_000;

function unconfirmed() {
  return new Error('Expo delivery not confirmed');
}

async function readTickets(
  response: IncomingMessage,
  signal: AbortSignal,
  accessToken?: string
): Promise<unknown[]> {
  const length = response.headers['content-length'];
  const encoding = response.headers['content-encoding'];
  if (
    response.statusCode !== 200 ||
    response.headers['content-range'] !== undefined ||
    (encoding !== undefined && encoding !== 'identity') ||
    (length !== undefined &&
      (!/^\d+$/.test(length) || Number(length) > MAX_REPLY_BYTES)) ||
    response.headers['content-type']?.split(';')[0]?.trim().toLowerCase() !==
      'application/json'
  ) {
    response.destroy();
    throw unconfirmed();
  }

  const data = Buffer.allocUnsafe(MAX_REPLY_BYTES);
  let size = 0;
  for await (const chunk of response) {
    if (
      signal.aborted ||
      !Buffer.isBuffer(chunk) ||
      chunk.length > data.length - size
    )
      throw unconfirmed();
    data.set(chunk, size);
    size += chunk.length;
  }
  if (
    signal.aborted ||
    !response.complete ||
    (length !== undefined && Number(length) !== size)
  )
    throw unconfirmed();

  const decoded = parseBoundedUniqueJumiaJson(
    new TextDecoder('utf-8', { fatal: true }).decode(data.subarray(0, size))
  )?.body;
  if (
    !decoded ||
    typeof decoded !== 'object' ||
    Object.keys(decoded).length !== 1 ||
    !('data' in decoded) ||
    !Array.isArray(decoded.data)
  )
    throw unconfirmed();
  const tickets: unknown[] = decoded.data;
  if (
    accessToken &&
    tickets.some(
      (ticket) =>
        !!ticket &&
        typeof ticket === 'object' &&
        'id' in ticket &&
        typeof ticket.id === 'string' &&
        ticket.id.includes(accessToken)
    )
  )
    throw unconfirmed();
  return tickets;
}

/** Fixed HTTPS destination; no SDK, proxy agent, redirects, or replay. */
export async function sendExpoPushOnce(
  messages: ExpoPushMessage[],
  accessToken?: string
): Promise<unknown[]> {
  const body = JSON.stringify(messages);
  const bytes = Buffer.byteLength(body);
  if (bytes > MAX_POST_BYTES) throw unconfirmed();

  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<unknown[]>((resolve, reject) => {
      const fail = () => reject(unconfirmed());
      timer = setTimeout(() => {
        controller.abort();
        fail();
      }, DEADLINE_MS);
      const outgoing = request(
        new URL(EXPO_SEND_URL),
        {
          agent: false,
          rejectUnauthorized: true,
          method: 'POST',
          signal: controller.signal,
          headers: {
            accept: 'application/json',
            'accept-encoding': 'identity',
            'content-type': 'application/json',
            'content-length': String(bytes),
            ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
          },
        },
        (response) => {
          void readTickets(response, controller.signal, accessToken).then(
            resolve,
            fail
          );
        }
      );
      outgoing.once('error', fail);
      outgoing.once('upgrade', (_response, socket) => {
        socket.destroy();
        fail();
      });
      outgoing.end(body);
    });
  } finally {
    clearTimeout(timer);
  }
}
