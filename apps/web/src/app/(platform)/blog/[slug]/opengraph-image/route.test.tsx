import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockImage } = vi.hoisted(() => ({
  mockImage: vi.fn(),
}));

vi.mock('../opengraph-image-renderer', () => ({
  default: (...args: unknown[]) => mockImage(...args),
}));

import { GET } from './route';

describe('GET /blog/[slug]/opengraph-image', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('delegates directly to the dynamic platform blog OG image renderer', async () => {
    const response = new Response('png-bytes', {
      headers: { 'Content-Type': 'image/png' },
      status: 200,
    });
    mockImage.mockResolvedValue(response);

    const params = Promise.resolve({ slug: 'ai-revolutionizing-ecommerce' });
    const result = await GET(
      new Request(
        'https://usebaci.com/blog/ai-revolutionizing-ecommerce/opengraph-image'
      ),
      { params }
    );

    expect(mockImage).toHaveBeenCalledWith({ params });
    expect(result).toBe(response);
  });
});
