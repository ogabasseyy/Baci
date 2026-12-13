import { createHash } from 'node:crypto';
import { beforeEach, expect, it, vi } from 'vitest';
import { prepareJumiaWebOrderExpoAcceptance } from './web-order-expo-acceptance';
import {
  bodyOne,
  bodyTwo,
  held,
  idOne,
  idTwo,
  one,
  tokenOne,
  wire,
  work,
} from './web-order-expo-acceptance.test-support';

const { send } = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock('./jumia-single-https-attempt', () => ({
  sendJumiaSingleHttpsAttempt: send,
}));

const rejected = {
  status: 'error',
  message: `The registration ${tokenOne} is invalid.`,
  details: { error: 'DeviceNotRegistered' },
};

beforeEach(() => send.mockReset());

it.each([
  [[one, rejected], idOne, idTwo],
  [[rejected, one], idTwo, idOne],
] as const)('projects a complete mixed receipt in exact positional order %#', async (data, acceptedId, rejectedId) => {
  const input = work();
  const signal = new AbortController().signal;
  const prepared = prepareJumiaWebOrderExpoAcceptance(input, signal);
  send.mockResolvedValueOnce(wire(JSON.stringify({ data })));
  await expect(prepared?.sendOnce(signal)).resolves.toEqual({
    kind: 'expo-partial',
    claim: input.claim,
    payloadSha256: createHash('sha256')
      .update(`[${bodyOne},${bodyTwo}]`)
      .digest('hex'),
    tickets: [{ registrationId: acceptedId, ticketId: 'opaque_ticket-1' }],
    rejectedRegistrationIds: [rejectedId],
  });
  await expect(prepared?.sendOnce(signal)).resolves.toEqual(held);
  expect(send).toHaveBeenCalledTimes(1);
});

it('binds every rejected position to its intended registration without returning provider text', async () => {
  const signal = new AbortController().signal;
  const input = work();
  const prepared = prepareJumiaWebOrderExpoAcceptance(input, signal);
  send.mockResolvedValueOnce(
    wire(JSON.stringify({ data: [rejected, rejected] }))
  );
  await expect(prepared?.sendOnce(signal)).resolves.toEqual({
    kind: 'expo-no-reachable-devices',
    claim: input.claim,
    payloadSha256: createHash('sha256')
      .update(`[${bodyOne},${bodyTwo}]`)
      .digest('hex'),
    rejectedRegistrationIds: [idOne, idTwo],
  });
  await expect(prepared?.sendOnce(signal)).resolves.toEqual(held);
});

it.each([
  ['missing position', [one]],
  ['extra position', [one, rejected, rejected]],
  [
    'unknown error',
    [one, { ...rejected, details: { error: 'MessageRateExceeded' } }],
  ],
  ['missing error details', [one, { status: 'error' }]],
  ['bad error message', [one, { ...rejected, message: { raw: tokenOne } }]],
  ['overlong error message', [one, { ...rejected, message: 'é'.repeat(2049) }]],
  ['error with a ticket ID', [one, { ...rejected, id: 'ambiguous' }]],
  [
    'error detail with an extra field',
    [one, { ...rejected, details: { ...rejected.details, token: tokenOne } }],
  ],
  [
    'token-looking accepted ticket',
    [{ ...one, id: 'synthetic-registration-1' }, rejected],
  ],
])('holds %s without returning a partial receipt', async (_name, data) => {
  const signal = new AbortController().signal;
  const prepared = prepareJumiaWebOrderExpoAcceptance(work(), signal);
  send.mockResolvedValueOnce(wire(JSON.stringify({ data })));
  await expect(prepared?.sendOnce(signal)).resolves.toEqual(held);
  await expect(prepared?.sendOnce(signal)).resolves.toEqual(held);
  expect(send).toHaveBeenCalledTimes(1);
});

it('holds duplicate accepted ticket IDs in an otherwise complete mixed response', async () => {
  const input = work();
  input.recipients.push({
    ...input.recipients[0],
    registrationId: '77777777-7777-4777-8777-777777777777',
    token: 'ExpoPushToken[synthetic-registration-3]',
  });
  const signal = new AbortController().signal;
  const prepared = prepareJumiaWebOrderExpoAcceptance(input, signal);
  send.mockResolvedValueOnce(
    wire(JSON.stringify({ data: [one, rejected, one] }))
  );
  await expect(prepared?.sendOnce(signal)).resolves.toEqual(held);
  await expect(prepared?.sendOnce(signal)).resolves.toEqual(held);
  expect(send).toHaveBeenCalledTimes(1);
});

it('holds a mixed response with a top-level error', async () => {
  const signal = new AbortController().signal;
  const prepared = prepareJumiaWebOrderExpoAcceptance(work(), signal);
  send.mockResolvedValueOnce(
    wire(JSON.stringify({ data: [one, rejected], errors: [{ code: 'error' }] }))
  );
  await expect(prepared?.sendOnce(signal)).resolves.toEqual(held);
  await expect(prepared?.sendOnce(signal)).resolves.toEqual(held);
  expect(send).toHaveBeenCalledTimes(1);
});
