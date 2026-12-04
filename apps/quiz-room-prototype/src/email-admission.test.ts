import { expect, it } from 'vitest';
import { runtime } from './admission.test-support';

it('keeps an email claim exclusive after commitment', async () => {
  const email = runtime().EMAIL_ADMISSION.getByName('email');
  await expect(email.change('owner', 'reserve', 1)).resolves.toBe('pending');
  await expect(email.change('owner', 'commit', 1)).resolves.toBe('committed');
  await expect(email.change('other', 'reserve', 1)).resolves.toBe('full');
});
