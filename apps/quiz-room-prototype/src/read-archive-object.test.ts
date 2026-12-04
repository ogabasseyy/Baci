import { expect, it, vi } from 'vitest';
import { readArchiveObject } from './read-archive-object';

it('reads a present, bounded object by its exact key', async () => {
  const text = vi.fn().mockResolvedValue('signed archive');
  const get = vi.fn().mockResolvedValue({ size: 14, text });
  await expect(readArchiveObject({ get }, 'archive/key')).resolves.toBe(
    'signed archive'
  );
  expect(get).toHaveBeenCalledWith('archive/key');
  expect(text).toHaveBeenCalledOnce();
});

it('rejects missing or oversized objects before reading the body', async () => {
  const text = vi.fn();
  const get = vi
    .fn()
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({
      size: 2 * 1024 * 1024 + 1,
      text,
    });
  await expect(readArchiveObject({ get }, 'missing')).rejects.toThrow(
    'Missing sealed archive'
  );
  await expect(readArchiveObject({ get }, 'oversized')).rejects.toThrow(
    'exceeds size limit'
  );
  expect(text).not.toHaveBeenCalled();
});
