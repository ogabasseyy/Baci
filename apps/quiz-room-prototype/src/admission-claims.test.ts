import { expect, it } from 'vitest';
import { runtime } from './admission.test-support';

it('enforces the same cap transitions across its scoped bindings', async () => {
  for (const binding of [runtime().DEVICE_CAP, runtime().EMAIL_ADMISSION]) {
    const claim = binding.getByName('scope');
    await expect(claim.change('owner', 'reserve', 1)).resolves.toBe('pending');
    await expect(claim.change('owner', 'reserve', 1)).resolves.toBe('pending');
    await expect(claim.change('other', 'reserve', 1)).resolves.toBe('full');
  }
});
