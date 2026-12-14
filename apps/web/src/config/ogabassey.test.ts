import { stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import {
  OGABASSEY_BRAND_NAME,
  OGABASSEY_DESCRIPTION,
  OGABASSEY_SANTA_SOCIAL_IMAGE_URL,
  OGABASSEY_SOCIAL_IMAGE_URL,
  OGABASSEY_SUPPORT_EMAIL,
  OGABASSEY_TITLE,
} from './ogabassey';

describe('ogabassey config constants', () => {
  it('uses canonical Ogabassey Title Case branding and approved homepage title', () => {
    expect(OGABASSEY_BRAND_NAME).toBe('Ogabassey');
    expect(OGABASSEY_TITLE).toBe(
      'Ogabassey — Phones, Laptops, Swaps & Pay Small Small'
    );
    expect(OGABASSEY_TITLE.length).toBeLessThanOrEqual(60);
    expect(OGABASSEY_TITLE).not.toContain('OgaBassey');
    expect(OGABASSEY_TITLE).not.toContain('Official Online Store');
  });

  it('uses the approved non-VTU homepage description within SERP bounds', () => {
    expect(OGABASSEY_DESCRIPTION).toBe(
      'Shop new, open-box & tested UK-used iPhones, Samsung, laptops & gaming in Nigeria. Swap devices, book repairs, or Pay Small Small with GIGL delivery.'
    );
    expect(OGABASSEY_DESCRIPTION.length).toBeLessThanOrEqual(160);
    expect(OGABASSEY_DESCRIPTION).not.toMatch(
      /\b(airtime|data|subscriptions)\b/i
    );
  });

  it('uses the approved public support email', () => {
    expect(OGABASSEY_SUPPORT_EMAIL).toBe('support@ogabassey.com');
  });
});

it.each([
  OGABASSEY_SOCIAL_IMAGE_URL,
  OGABASSEY_SANTA_SOCIAL_IMAGE_URL,
])('ships a small, decodable social card at %s', async (url) => {
  const asset = new URL(url);
  expect(asset.origin).toBe('https://ogabassey.com');
  const path = fileURLToPath(
    new URL(`../../public${asset.pathname}`, import.meta.url)
  );
  const image = sharp(path);
  expect(await image.metadata()).toMatchObject({
    format: 'jpeg',
    width: 1200,
    height: 630,
  });
  expect((await stat(path)).size).toBeLessThan(300_000);
});
