// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MyCoverClient } from '@/lib/mycover';

vi.mock('@/lib/logger', () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

import {
  hasValidImageMagicBytes,
  isAllowedDevicePhotoUrl,
  resolveMyCoverDeviceImage,
} from './upload-device-photo';

const VALID_JPEG = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0,
]);
const VALID_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0,
]);
const VALID_WEBP = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50,
]);

describe('upload-device-photo', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('validates allowlisted HTTPS photo hosts and blocks SSRF targets', () => {
    expect(isAllowedDevicePhotoUrl('https://cdn.ogabassey.com/photo.jpg')).toBe(
      true
    );
    expect(
      isAllowedDevicePhotoUrl('https://abc.supabase.co/storage/photo.png')
    ).toBe(true);
    expect(isAllowedDevicePhotoUrl('http://cdn.ogabassey.com/photo.jpg')).toBe(
      false
    );
    expect(isAllowedDevicePhotoUrl('https://127.0.0.1/internal')).toBe(false);
    expect(isAllowedDevicePhotoUrl('https://evil.example.com/a.jpg')).toBe(
      false
    );
    expect(isAllowedDevicePhotoUrl('not-a-url')).toBe(false);
  });

  it('validates JPEG, PNG, and WebP magic bytes and rejects invalid buffers', () => {
    expect(hasValidImageMagicBytes(VALID_JPEG)).toBe(true);
    expect(hasValidImageMagicBytes(VALID_PNG)).toBe(true);
    expect(hasValidImageMagicBytes(VALID_WEBP)).toBe(true);
    expect(hasValidImageMagicBytes(new Uint8Array([0xff, 0xd8]))).toBe(false);
    expect(hasValidImageMagicBytes(new Uint8Array(12))).toBe(false);
  });

  it('uploads validated file blobs and rejects empty, oversized, or non-image files', async () => {
    const uploadFile = vi.fn().mockResolvedValue({ upload_id: 'up_123' });
    const myCover = { uploadFile } as unknown as MyCoverClient;

    await expect(
      resolveMyCoverDeviceImage({
        myCover,
        uploadedFile: new Blob([VALID_PNG], { type: 'image/png' }),
        uploadedFilename: 'device.png',
      })
    ).resolves.toBe('up_123');
    expect(uploadFile).toHaveBeenCalledWith(expect.any(Blob), 'device.png');

    await expect(
      resolveMyCoverDeviceImage({
        myCover,
        uploadedFile: new Blob([], { type: 'image/jpeg' }),
      })
    ).rejects.toThrow(/between 1 byte and 5MB/);

    await expect(
      resolveMyCoverDeviceImage({
        myCover,
        uploadedFile: new Blob([new Uint8Array(5 * 1024 * 1024 + 1)], {
          type: 'image/jpeg',
        }),
      })
    ).rejects.toThrow(/between 1 byte and 5MB/);

    await expect(
      resolveMyCoverDeviceImage({
        myCover,
        uploadedFile: new Blob([new Uint8Array(16)], { type: 'image/jpeg' }),
      })
    ).rejects.toThrow(/valid JPEG, PNG, or WebP/);
  });

  it('passes through existing upload IDs and fetches allowlisted URLs cleanly', async () => {
    const uploadFile = vi.fn().mockResolvedValue({ upload_id: 'up_url_1' });
    const myCover = { uploadFile } as unknown as MyCoverClient;

    await expect(
      resolveMyCoverDeviceImage({ myCover, imageUrlOrUploadId: 'existing_id' })
    ).resolves.toBe('existing_id');

    await expect(
      resolveMyCoverDeviceImage({ myCover, imageUrlOrUploadId: '  ' })
    ).rejects.toThrow(/device photo is required/i);

    await expect(
      resolveMyCoverDeviceImage({
        myCover,
        imageUrlOrUploadId: 'https://169.254.169.254/latest',
      })
    ).rejects.toThrow(/not allowlisted/);

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(VALID_JPEG, {
        status: 200,
        headers: { 'content-type': 'image/jpeg' },
      })
    );
    await expect(
      resolveMyCoverDeviceImage({
        myCover,
        imageUrlOrUploadId: 'https://cdn.ogabassey.com/device.jpg',
      })
    ).resolves.toBe('up_url_1');
  });
});
