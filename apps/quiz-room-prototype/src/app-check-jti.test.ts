import { expect, it } from 'vitest';
import { runtime } from './admission.test-support';

it('rejects expired App Check tokens and permits only same-owner retries', async () => {
  const attestation = runtime().APP_CHECK_JTI.getByName('jti');
  await expect(attestation.consume('first', Date.now() - 1)).resolves.toBe(
    false
  );
  const expiresAt = Date.now() + 60_000;
  await expect(attestation.consume('first', expiresAt)).resolves.toBe(true);
  await expect(attestation.consume('first', expiresAt)).resolves.toBe(true);
  await expect(attestation.consume('other', expiresAt)).resolves.toBe(false);
});
