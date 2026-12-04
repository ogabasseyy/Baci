import { expect, it } from 'vitest';
import { runtime } from './admission.test-support';

it('returns capacity only when a pending claim is released', async () => {
  const device = runtime().DEVICE_CAP.getByName('device');
  await expect(device.change('first', 'reserve', 1)).resolves.toBe('pending');
  await expect(device.change('next', 'reserve', 1)).resolves.toBe('full');
  await expect(device.change('first', 'release', 1)).resolves.toBe('released');
  await expect(device.change('next', 'reserve', 1)).resolves.toBe('pending');
  await expect(device.change('next', 'commit', 1)).resolves.toBe('committed');
  await expect(device.change('next', 'release', 1)).resolves.toBe('committed');
  await expect(device.change('third', 'reserve', 1)).resolves.toBe('full');
});
