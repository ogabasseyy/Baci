import { isUsableEdgeTicketSession } from './is-usable-edge-ticket-session';

const endMs = Date.parse('2026-12-01T09:15:00.000Z');
const session = {
  endsAt: new Date(endMs).toISOString(),
  merchantId: 'merchant',
  ticket: 'bqt1.payload.sig',
};

it('limits gameplay tickets to 60 seconds past the event end', () => {
  expect(isUsableEdgeTicketSession(session, endMs + 59_999)).toBe(true);
  expect(isUsableEdgeTicketSession(session, endMs + 60_000)).toBe(false);
});

it('honors an earlier ticket expiry and the requested merchant', () => {
  const expiresAtMs = endMs + 1_000;
  const payload = Buffer.from(JSON.stringify({ expiresAtMs })).toString(
    'base64url'
  );
  const scoped = { ...session, ticket: `bqt1.${payload}.sig` };
  expect(isUsableEdgeTicketSession(scoped, endMs, 'other')).toBe(false);
  expect(isUsableEdgeTicketSession(scoped, expiresAtMs - 1, 'merchant')).toBe(
    true
  );
  expect(isUsableEdgeTicketSession(scoped, expiresAtMs, 'merchant')).toBe(
    false
  );
});

it('enforces signed ticket expiry before event end without atob or Buffer', () => {
  const expiresAtMs = endMs - 10_000;
  const payload = Buffer.from(JSON.stringify({ expiresAtMs })).toString(
    'base64url'
  );
  const scoped = { ...session, ticket: `bqt1.${payload}.sig` };
  const atob = globalThis.atob;
  const buffer = globalThis.Buffer;
  Reflect.deleteProperty(globalThis, 'atob');
  Reflect.deleteProperty(globalThis, 'Buffer');
  let beforeExpiry: boolean;
  let atExpiry: boolean;
  try {
    beforeExpiry = isUsableEdgeTicketSession(scoped, expiresAtMs - 1);
    atExpiry = isUsableEdgeTicketSession(scoped, expiresAtMs);
  } finally {
    globalThis.atob = atob;
    globalThis.Buffer = buffer;
  }
  expect(beforeExpiry).toBe(true);
  expect(atExpiry).toBe(false);
});
