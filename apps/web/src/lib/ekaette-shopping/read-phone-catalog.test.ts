import { expect, it } from 'vitest';
import { readPhoneCatalog } from './read-phone-catalog';

it('does not start a read after cancellation or retry a failed read as a timeout', async () => {
  const controller = new AbortController();
  let calls = 0;
  const load = async () => {
    calls++;
    throw new Error('unavailable');
  };
  await expect(readPhoneCatalog(controller.signal, load, true)).rejects.toThrow(
    'unavailable'
  );
  controller.abort();
  await expect(
    readPhoneCatalog(controller.signal, load, true)
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect(calls).toBe(1);
});
