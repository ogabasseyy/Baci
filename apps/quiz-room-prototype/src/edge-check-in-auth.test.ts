import { generateKeyPair, SignJWT } from 'jose';
import { expect, it, vi } from 'vitest';
import { createEmptyControlState } from './control-state';
import { EventCoordinatorEngine } from './coordinator';
import {
  assertAdmissionEligible,
  verifyAdmissionAppCheck,
} from './edge-check-in-auth';
import { NodeSqliteAdapter } from './node-sqlite-adapter';

it('suspends admission after the source stops while the coordinator keeps refreshing', () => {
  const engine = new EventCoordinatorEngine({
    storage: new NodeSqliteAdapter(':memory:'),
    roomClient: { sealRoom: vi.fn() },
  });
  engine.setControlState('event', {
    ...createEmptyControlState(1000),
    sourceConfirmedAtMs: 1000,
  });
  const subject = { eventId: 'event', customerId: 'customer', userId: 'user' };
  expect(() =>
    assertAdmissionEligible(
      engine.refreshControlStateFreshness('event', 61000),
      subject,
      61000
    )
  ).not.toThrow();
  expect(() =>
    assertAdmissionEligible(
      engine.refreshControlStateFreshness('event', 61001),
      subject,
      61001
    )
  ).toThrow('source');
});

it('requires a signed unexpired Firebase App Check jti for the configured app', async () => {
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const jwt = new SignJWT({})
    .setProtectedHeader({ alg: 'RS256' })
    .setIssuer('https://firebaseappcheck.googleapis.com/123')
    .setAudience('projects/123')
    .setSubject('app')
    .setIssuedAt()
    .setExpirationTime('2m');
  const verify = (token: string) =>
    verifyAdmissionAppCheck(token, '123', 'app', async () => publicKey);
  await expect(verify(await jwt.sign(privateKey))).rejects.toMatchObject({
    status: 401,
  });
  await expect(
    verify(await jwt.setJti('unique').sign(privateKey))
  ).resolves.toMatchObject({ jti: 'unique' });
  const signed = await jwt.sign(privateKey);
  await expect(
    verifyAdmissionAppCheck(signed, '123', 'app', async () => {
      throw new Error('upstream unavailable');
    })
  ).rejects.toMatchObject({ status: 503 });
  await expect(
    verify(
      await jwt
        .setExpirationTime(Math.floor(Date.now() / 1000))
        .sign(privateKey)
    )
  ).rejects.toMatchObject({ status: 401 });
});
