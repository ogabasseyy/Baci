import { expect, it, vi } from 'vitest';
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

it('retains ownership until token expiry and clears expired claims on alarm', async () => {
  const attestation = runtime().APP_CHECK_JTI.getByName('expiring-jti');
  const clock = vi.spyOn(Date, 'now').mockReturnValue(1_000);
  try {
    const expiresAt = 2_000;
    await expect(attestation.consume('owner', expiresAt)).resolves.toBe(true);
    clock.mockReturnValue(expiresAt - 1);
    await expect(attestation.consume('other', expiresAt)).resolves.toBe(false);
    clock.mockReturnValue(expiresAt);
    await attestation.alarm();
    await expect(attestation.consume('owner', expiresAt)).resolves.toBe(false);
    await expect(attestation.consume('other', expiresAt + 1000)).resolves.toBe(
      true
    );
  } finally {
    clock.mockRestore();
  }
});
