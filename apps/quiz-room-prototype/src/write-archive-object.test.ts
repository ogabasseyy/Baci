import { expect, it, vi } from 'vitest';
import { writeArchiveObject } from './write-archive-object';

const key = 'archive/key';
const checksum =
  'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';

it('verifies an identical immutable retry and returns the matching checksum', async () => {
  const put = vi.fn().mockResolvedValue(null);
  const get = vi
    .fn()
    .mockResolvedValue({ size: 3, text: () => Promise.resolve('abc') });

  await expect(writeArchiveObject({ get, put }, key, 'abc')).resolves.toBe(
    checksum
  );
  expect(put).toHaveBeenCalledExactlyOnceWith(key, 'abc', {
    onlyIf: { etagDoesNotMatch: '*' },
    sha256: checksum,
  });
  expect(get).toHaveBeenCalledExactlyOnceWith(key);
});

it('rejects a conflicting stored body instead of overwriting it', async () => {
  const put = vi.fn().mockResolvedValue(null);
  const get = vi
    .fn()
    .mockResolvedValue({ size: 3, text: () => Promise.resolve('xyz') });
  await expect(writeArchiveObject({ get, put }, key, 'abc')).rejects.toThrow(
    'Room archive checksum mismatch'
  );
  expect(put).toHaveBeenCalledOnce();
});

it('checks UTF-8 size before touching storage', async () => {
  const get = vi.fn();
  const put = vi.fn();
  await expect(
    writeArchiveObject({ get, put }, key, 'é'.repeat(1024 * 1024 + 1))
  ).rejects.toThrow('exceeds size limit');
  expect(put).not.toHaveBeenCalled();
  expect(get).not.toHaveBeenCalled();
});
