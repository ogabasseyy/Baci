import { beforeEach, describe, expect, it, vi } from 'vitest';

const { requestLibraryPermMock, launchLibraryMock } = vi.hoisted(() => ({
  requestLibraryPermMock: vi.fn(),
  launchLibraryMock: vi.fn(),
}));

vi.mock('expo-image-picker', () => ({
  requestCameraPermissionsAsync: vi.fn(),
  requestMediaLibraryPermissionsAsync: requestLibraryPermMock,
  launchCameraAsync: vi.fn(),
  launchImageLibraryAsync: launchLibraryMock,
}));

vi.mock('@/lib/supabase', () => ({
  supabase: { storage: { from: vi.fn() } },
}));

vi.mock('@/lib/upload/readUploadBytes', () => ({
  readUploadBytes: vi.fn(),
}));

import { pickAgentPhoto } from './agent-photo-attach';

describe('pickAgentPhoto', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requestLibraryPermMock.mockResolvedValue({ status: 'granted' });
  });

  it('labels non-JPEG selections with their actual mediaType in both metadata and dataUrl', async () => {
    launchLibraryMock.mockResolvedValueOnce({
      canceled: false,
      assets: [
        {
          uri: 'file:///tmp/item.png',
          mimeType: 'image/png',
          base64: 'iVBORw0KGgo=',
          fileName: null,
        },
      ],
    });

    const photo = await pickAgentPhoto('library');
    expect(photo).not.toBeNull();
    expect(photo?.mediaType).toBe('image/png');
    expect(photo?.dataUrl).toBe('data:image/png;base64,iVBORw0KGgo=');
    expect(photo?.fileName).toMatch(/\.png$/);
  });
});
