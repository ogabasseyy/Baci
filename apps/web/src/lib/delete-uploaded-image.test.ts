import { beforeEach, describe, expect, it, vi } from 'vitest';
import { deleteUploadedImage } from './delete-uploaded-image';

const { mockRemove, mockFrom } = vi.hoisted(() => ({
  mockRemove: vi.fn(),
  mockFrom: vi.fn(),
}));

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    storage: {
      from: mockFrom,
    },
  }),
}));

describe('deleteUploadedImage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRemove.mockResolvedValue({ error: null });
    mockFrom.mockReturnValue({ remove: mockRemove });
  });

  it('removes the decoded storage object path for a public bucket URL', async () => {
    await deleteUploadedImage(
      'https://cdn.example.com/storage/v1/object/public/images/folder%2Fphoto.png?t=123'
    );

    expect(mockFrom).toHaveBeenCalledWith('images');
    expect(mockRemove).toHaveBeenCalledWith(['folder/photo.png']);
  });

  it('ignores URLs outside the target public storage bucket', async () => {
    await deleteUploadedImage('https://example.com/other/photo.png');

    expect(mockFrom).not.toHaveBeenCalled();
    expect(mockRemove).not.toHaveBeenCalled();
  });

  it('ignores malformed percent-encoded paths without throwing', async () => {
    await deleteUploadedImage(
      'https://cdn.example.com/storage/v1/object/public/images/%E0%A4%A'
    );

    expect(mockFrom).not.toHaveBeenCalled();
  });
});
