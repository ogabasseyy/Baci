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
