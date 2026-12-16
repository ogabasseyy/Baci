import { randomBytes } from 'node:crypto';
import sharp from 'sharp';
import { expect, it } from 'vitest';
import { normalizeDesignAsset } from './asset-service';
import { mobileBanner } from './mobile-banner';

it('fits detailed banners through the actual PNG normalizer', async () => {
  const bytes = await sharp(randomBytes(1280 * 1280 * 3), {
    raw: { width: 1280, height: 1280, channels: 3 },
  })
    .jpeg()
    .toBuffer();
  expect(bytes.length).toBeLessThan(2097152);
  const png = await mobileBanner(sharp(bytes));
  const saved = await normalizeDesignAsset({
    mime: 'image/png',
    bytes: png,
    alt: 'Banner',
  });
  expect(saved.bytes.length).toBeLessThanOrEqual(2097152);
});
