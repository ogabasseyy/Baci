import sharp from 'sharp';
import { expect, it, vi } from 'vitest';
import { fullFixture } from './fixture';
import { resolveImages } from './resolve-images';

it('validates CDN bytes, skips redirects and invalid images, deduplicates and never uses other hosts', async () => {
  const input = fullFixture(3);
  const image = await sharp({
    create: { width: 40, height: 40, channels: 3, background: 'blue' },
  })
    .png()
    .toBuffer();
  const base = 'https://cdn.ogabassey.com/core-assets/products/';
  const rows = input.rows.map((r) => ({
    ...r,
    images: [],
    fallback: [`${base}bad.jpg`, `${base}good.png`],
  }));
  const read = vi.fn(async (url: string) =>
    url.endsWith('good.png')
      ? new Response(new Uint8Array(image), {
          headers: { 'Content-Type': 'image/png' },
        })
      : new Response('oops', { headers: { 'Content-Type': 'image/jpeg' } })
  );
  const result = await resolveImages({ ...input, rows }, read);
  expect(result.rows.every((r) => r.images[0] === `${base}good.png`)).toBe(
    true
  );
  expect(read).toHaveBeenCalledTimes(2);
  expect(read).toHaveBeenCalledWith(
    `${base}good.png`,
    expect.objectContaining({ redirect: 'error' })
  );
  await expect(
    resolveImages(
      {
        ...input,
        rows: rows.map((r) => ({
          ...r,
          fallback: ['https://example.com/a.jpg'],
        })),
      },
      read
    )
  ).rejects.toThrow();
});
