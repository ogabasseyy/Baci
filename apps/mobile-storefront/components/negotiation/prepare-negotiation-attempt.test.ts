import { beforeEach, expect, it, jest } from '@jest/globals';
import { randomUUID } from 'expo-crypto';
import {
  createNegotiationSessionId,
  uploadNegotiationEvidence,
} from './negotiation-evidence';
import { prepareNegotiationAttempt } from './prepare-negotiation-attempt';

jest.mock('expo-crypto', () => ({ randomUUID: jest.fn() }));
jest.mock('./negotiation-evidence', () => ({
  createNegotiationSessionId: jest.fn(),
  uploadNegotiationEvidence: jest.fn(),
}));

const payload = {
  merchant_id: 'shop',
  customer_id: 'buyer',
  customer_phone: '2348031234567',
  offered_price: 82000,
};
const file = 'file:///photo.jpg';

beforeEach(() => {
  jest.resetAllMocks();
  jest
    .mocked(randomUUID)
    .mockReturnValueOnce('first')
    .mockReturnValueOnce('second');
  jest
    .mocked(createNegotiationSessionId)
    .mockReturnValueOnce('mobile-first')
    .mockReturnValueOnce('mobile-second');
  jest
    .mocked(uploadNegotiationEvidence)
    .mockResolvedValueOnce('shop/a.jpg')
    .mockResolvedValueOnce('shop/b.jpg');
});

it('reuses the original IDs and uploaded proof on an unchanged retry', async () => {
  const first = await prepareNegotiationAttempt(null, payload, '', file);
  expect(first).toMatchObject({
    id: 'first',
    session_id: 'mobile-first',
    evidence_url: 'shop/a.jpg',
  });
  expect(await prepareNegotiationAttempt(first, { ...payload }, '', file)).toBe(
    first
  );
  expect(uploadNegotiationEvidence).toHaveBeenCalledWith(file, 'shop');
  expect(uploadNegotiationEvidence).toHaveBeenCalledTimes(1);
  expect(randomUUID).toHaveBeenCalledTimes(1);
});

it.each<[string, typeof payload, string]>([
  ['merchant', { ...payload, merchant_id: 'other' }, file],
  ['account', { ...payload, customer_id: 'other' }, file],
  ['phone', { ...payload, customer_phone: '2348031234568' }, file],
  ['price', { ...payload, offered_price: 83000 }, file],
  ['photo', payload, 'file:///replacement.jpg'],
])('creates a new attempt when the %s changes', async (_, next, photo) => {
  const first = await prepareNegotiationAttempt(null, payload, '', file);
  const retry = await prepareNegotiationAttempt(first, next, '', photo);
  expect(retry).toMatchObject({
    id: 'second',
    session_id: 'mobile-second',
    evidence_url: 'shop/b.jpg',
  });
  expect(uploadNegotiationEvidence).toHaveBeenLastCalledWith(
    photo,
    next.merchant_id
  );
});

it('uses the active link and ignores an unused photo until the link changes', async () => {
  const link = 'https://example.com/a';
  const first = await prepareNegotiationAttempt(null, payload, link, file);
  expect(await prepareNegotiationAttempt(first, payload, link, null)).toBe(
    first
  );
  const next = await prepareNegotiationAttempt(
    first,
    payload,
    'https://example.com/b',
    null
  );
  expect(next).toMatchObject({
    id: 'second',
    evidence_url: 'https://example.com/b',
  });
  expect(uploadNegotiationEvidence).not.toHaveBeenCalled();
});
