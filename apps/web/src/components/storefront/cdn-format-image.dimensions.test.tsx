// @vitest-environment jsdom

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

// Restore the real 'next/image' module so getOgabasseyImageFormatProps calls the
// real getImageProps implementation instead of vitest.setup.ts's stub.
vi.mock('next/image', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next/image')>();
  return { ...actual };
});

import { CdnFormatImage } from './cdn-format-image';

const CDN = 'https://cdn.ogabassey.com';

describe('CdnFormatImage explicit dimensions', () => {
  it('emits integer width and height on both <source> and lazy <img> with bounded responsive srcSet for CDN cards', () => {
    const markup = renderToStaticMarkup(
      <CdnFormatImage
        alt="Card image"
        className="h-full w-full object-cover"
        fetchPriority="low"
        height={469}
        loading="lazy"
        maxSrcSetWidth={750}
        minSrcSetWidth={384}
        quality={50}
        sizes="(max-width: 767px) calc(100vw - 2rem), 430px"
        src={`${CDN}/core-assets/blog/card.jpg`}
        width={750}
      />
    );

    const doc = new DOMParser().parseFromString(markup, 'text/html');
    const source = doc.querySelector('picture source[type="image/avif"]');
    const img = doc.querySelector('picture img');

    expect(source).not.toBeNull();
    expect(source?.getAttribute('width')).toBe('750');
    expect(source?.getAttribute('height')).toBe('469');
    expect(source?.getAttribute('srcset')).toContain('384w');
    expect(source?.getAttribute('srcset')).toContain('750w');
    expect(source?.getAttribute('srcset')).not.toContain('1080w');

    expect(img).not.toBeNull();
    expect(img?.getAttribute('width')).toBe('750');
    expect(img?.getAttribute('height')).toBe('469');
    expect(img?.getAttribute('loading')).toBe('lazy');
    expect(img?.getAttribute('fetchpriority')).toBe('low');
    expect(img?.getAttribute('style') ?? '').not.toContain('position:absolute');
  });

  it('emits integer width and height on bare lazy <img> for non-CDN images', () => {
    const markup = renderToStaticMarkup(
      <CdnFormatImage
        alt="External card"
        className="h-full w-full object-cover"
        fetchPriority="low"
        height={469}
        loading="lazy"
        maxSrcSetWidth={750}
        minSrcSetWidth={384}
        quality={50}
        sizes="(max-width: 767px) calc(100vw - 2rem), 430px"
        src="https://cdn.example.com/blog/card.jpg"
        width={750}
      />
    );

    const doc = new DOMParser().parseFromString(markup, 'text/html');
    expect(doc.querySelector('picture')).toBeNull();
    const img = doc.querySelector('img');
    expect(img?.getAttribute('width')).toBe('750');
    expect(img?.getAttribute('height')).toBe('469');
    expect(img?.getAttribute('loading')).toBe('lazy');
  });

  it('omits width and height from <source> and <img> when fill is used', () => {
    const markup = renderToStaticMarkup(
      <CdnFormatImage
        alt="Hero"
        fill
        loading="eager"
        quality={50}
        sizes="100vw"
        src={`${CDN}/core-assets/blog/hero.jpg`}
      />
    );

    const doc = new DOMParser().parseFromString(markup, 'text/html');
    const source = doc.querySelector('picture source[type="image/avif"]');
    const img = doc.querySelector('picture img');

    expect(source?.hasAttribute('width')).toBe(false);
    expect(source?.hasAttribute('height')).toBe(false);
    expect(img?.hasAttribute('width')).toBe(false);
    expect(img?.hasAttribute('height')).toBe(false);
  });
});
