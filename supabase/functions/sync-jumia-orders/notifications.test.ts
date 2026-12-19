import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  formatJumiaAmount,
  readJumiaReceipts,
  sendJumiaPushNotification,
} from './notifications';

const order = {
  jumia_order_number: '42',
  customer_name: 'Customer',
  total_amount: 200,
  currency: 'NGN',
};
const send = () => sendJumiaPushNotification(['device'], order);
function reply(data: unknown, status = 200) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json(data, { status }))
  );
}
describe('Jumia Expo transport', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('formats requested currency', () =>
    expect(formatJumiaAmount(12500, 'NGN')).toContain('12,500'));
  it('holds non-success HTTP even with a plausible ticket', async () => {
    reply({ data: [{ status: 'ok', id: 'ticket' }] }, 500);
    await expect(send()).rejects.toThrow();
  });
  it.each([
    [],
    [{ status: 'ok' }],
    [{ status: 'ok', id: 'device' }],
    [{ status: 'error', id: 'ticket' }],
  ])('holds malformed response %#', async (...tickets) => {
    reply({ data: tickets });
    await expect(send()).rejects.toThrow();
  });
  it('distinguishes explicit rejection from acceptance', async () => {
    reply({
      data: [{ status: 'error', details: { error: 'MessageRateExceeded' } }],
    });
    await expect(send()).resolves.toEqual([]);
    reply({ data: [{ status: 'ok', id: 'ticket' }] });
    await expect(send()).resolves.toEqual(['ticket']);
  });
  it('requires all matching receipts and holds contradictory responses', async () => {
    reply({ data: { other: { status: 'ok' } } });
    await expect(readJumiaReceipts(['ticket'])).rejects.toThrow();
    reply({ data: { ticket: { status: 'ok', details: { error: 'error' } } } });
    await expect(readJumiaReceipts(['ticket'])).rejects.toThrow();
    reply({ data: { ticket: { status: 'ok' } } });
    await expect(readJumiaReceipts(['ticket'])).resolves.toBe(true);
  });
});
