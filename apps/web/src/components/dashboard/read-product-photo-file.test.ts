import { describe, expect, it, vi } from 'vitest';
import { readProductPhotoFile } from './read-product-photo-file';

describe('readProductPhotoFile', () => {
  it('rejects non-image files', async () => {
    const file = new File(['hello'], 'notes.txt', { type: 'text/plain' });

    await expect(readProductPhotoFile(file)).rejects.toThrow(
      'Please choose an image file (PNG, JPG, or WebP).'
    );
  });

  it('rejects images larger than 5 MB', async () => {
    const oversized = new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'a.png', {
      type: 'image/png',
    });

    await expect(readProductPhotoFile(oversized)).rejects.toThrow(
      'Image must be 5 MB or smaller.'
    );
  });

  it('resolves with the data URL for valid image files', async () => {
    const originalFileReader = globalThis.FileReader;
    class MockFileReader {
      result: string | null = 'data:image/png;base64,VALID';
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      readAsDataURL() {
        this.onload?.();
      }
    }
    vi.stubGlobal('FileReader', MockFileReader);

    try {
      const valid = new File(['img'], 'photo.png', { type: 'image/png' });
      await expect(readProductPhotoFile(valid)).resolves.toBe(
        'data:image/png;base64,VALID'
      );
    } finally {
      vi.stubGlobal('FileReader', originalFileReader);
    }
  });
});
