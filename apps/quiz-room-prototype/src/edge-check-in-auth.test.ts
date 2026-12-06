import { generateKeyPair, SignJWT } from 'jose';
import { expect, it } from 'vitest';
import { verifyAdmissionAppCheck } from './edge-check-in-auth';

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

it('checks the project number in single and multiple Firebase audiences', async () => {
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const jwt = new SignJWT({})
    .setProtectedHeader({ alg: 'RS256' })
    .setIssuer('https://firebaseappcheck.googleapis.com/123')
    .setSubject('app')
    .setJti('unique')
    .setIssuedAt()
    .setExpirationTime('2m');
  const verify = (token: string) =>
    verifyAdmissionAppCheck(token, '123', 'app', async () => publicKey);
  for (const audience of [
    'projects/123',
    ['projects/123', 'projects/example'],
  ]) {
    await expect(
      verify(await jwt.setAudience(audience).sign(privateKey))
    ).resolves.toMatchObject({ jti: 'unique' });
  }
  await expect(
    verify(
      await jwt
        .setAudience(['projects/other', 'projects/example'])
        .sign(privateKey)
    )
  ).rejects.toMatchObject({ status: 401 });
});
