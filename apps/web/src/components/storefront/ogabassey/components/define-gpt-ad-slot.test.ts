import { afterEach, describe, expect, it, vi } from 'vitest';
import { AD_CONFIG } from '../config/ads';
import { defineGptAdSlot } from './define-gpt-ad-slot';

const placement = AD_CONFIG.PRODUCT_GRID_MPU;

describe('defineGptAdSlot', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each([
    ['2026-12-21T22:59:59Z', '/blog', 'blog_grid', 0.8, null],
    ['2026-12-21T23:00:00Z', '/blog', 'blog_grid', 0.2, 'control'],
    ['2027-01-18T22:59:59Z', '/blog/hp', 'blog_mid_1', 0.8, 'multi'],
    ['2027-01-18T23:00:00Z', '/blog/hp', 'blog_end', 0.8, null],
    ['2026-12-25T12:00:00Z', '/imei-check', 'blog_grid', 0.8, null],
    ['2026-12-25T12:00:00Z', '/blog', 'utility', 0.8, null],
  ] as const)('scopes blog requests at %s on %s (%s)', async (date, pathname, position, draw, arm) => {
    vi.resetModules();
    const { defineGptAdSlot: define } = await import('./define-gpt-ad-slot');
    vi.useFakeTimers();
    vi.setSystemTime(new Date(date));
    vi.stubGlobal('location', { hostname: 'ogabassey.com', pathname });
    const slot = {
      addService: vi.fn(),
      defineSizeMapping: vi.fn(),
      setTargeting: vi.fn(),
    };
    const { builder, googletag } = createGoogleTag(slot);
    const random = vi.spyOn(Math, 'random').mockReturnValue(draw);
    for (const id of ['first', 'second']) {
      define(
        googletag,
        '/23331099951/blog_sidebar_mpu',
        id,
        AD_CONFIG.BLOG_SIDEBAR,
        { slot_position: position }
      );
      random.mockReturnValue(1 - draw);
    }
    const sizes =
      arm === 'multi'
        ? [
            [300, 250],
            [250, 250],
          ]
        : [300, 250];
    expect(googletag.defineSlot).toHaveBeenCalledWith(
      '/23331099951/blog_sidebar_mpu',
      sizes,
      'second'
    );
    expect(builder.addSize).toHaveBeenCalledWith([768, 0], sizes);
    expect(builder.addSize).toHaveBeenCalledWith([0, 0], sizes);
    expect(slot.setTargeting).toHaveBeenCalledWith('slot_position', position);
    expect(
      slot.setTargeting.mock.calls.filter(([k]) => k === 'blog_mpu_test')
    ).toEqual(
      arm
        ? [
            ['blog_mpu_test', arm],
            ['blog_mpu_test', arm],
          ]
        : []
    );
  });

  function createGoogleTag(slot: unknown) {
    const builder = { addSize: vi.fn(), build: vi.fn(() => ['mapping']) };
    builder.addSize.mockReturnValue(builder);
    const pubads = { name: 'pubads' };
    const googletag = {
      defineSlot: vi.fn(() => slot),
      pubads: vi.fn(() => pubads),
      sizeMapping: vi.fn(() => builder),
    } as unknown as typeof window.googletag;
    return { builder, googletag, pubads };
  }

  it('defines the slot with multi-size desktop and mobile size mappings when configured', () => {
    const slot = { addService: vi.fn(), defineSizeMapping: vi.fn() };
    slot.addService.mockReturnValue(slot);
    const { builder, googletag, pubads } = createGoogleTag(slot);

    const result = defineGptAdSlot(
      googletag,
      '/1/homepage_large_strip',
      'div-gpt-ad-home-strip',
      AD_CONFIG.HOMEPAGE_STRIP
    );

    expect(googletag.defineSlot).toHaveBeenCalledWith(
      '/1/homepage_large_strip',
      [
        [970, 90],
        [728, 90],
      ],
      'div-gpt-ad-home-strip'
    );
    expect(builder.addSize).toHaveBeenCalledWith(
      [768, 0],
      [
        [970, 90],
        [728, 90],
      ]
    );
    expect(builder.addSize).toHaveBeenCalledWith(
      [0, 0],
      [
        [320, 50],
        [300, 50],
      ]
    );
    expect(slot.defineSizeMapping).toHaveBeenCalledWith(['mapping']);
    expect(slot.addService).toHaveBeenCalledWith(pubads);
    expect(result).toBe(slot);
  });

  it('keeps single-tuple size definitions when no multi-size array is configured', () => {
    const slot = { addService: vi.fn(), defineSizeMapping: vi.fn() };
    slot.addService.mockReturnValue(slot);
    const { builder, googletag } = createGoogleTag(slot);

    defineGptAdSlot(
      googletag,
      '/1/in_feed_mpu',
      'div-gpt-ad-grid-mpu-4',
      AD_CONFIG.PRODUCT_GRID_MPU
    );

    expect(googletag.defineSlot).toHaveBeenCalledWith(
      '/1/in_feed_mpu',
      [300, 250],
      'div-gpt-ad-grid-mpu-4'
    );
    expect(builder.addSize).toHaveBeenCalledWith([768, 0], [300, 250]);
    expect(builder.addSize).toHaveBeenCalledWith([0, 0], [300, 250]);
  });

  it('returns null when GPT refuses the definition', () => {
    const { googletag } = createGoogleTag(null);

    expect(
      defineGptAdSlot(googletag, '/1/x', 'div-gpt-ad-x', placement)
    ).toBeNull();
  });

  it('applies per-slot key-value targeting when slotTargeting is supplied', () => {
    const slot = {
      addService: vi.fn(),
      defineSizeMapping: vi.fn(),
      setTargeting: vi.fn(),
    };
    slot.addService.mockReturnValue(slot);
    const { googletag } = createGoogleTag(slot);

    defineGptAdSlot(
      googletag,
      '/1/content_inline',
      'div-gpt-ad-blog-mid-post-1-2',
      AD_CONFIG.CONTENT_BREAK,
      { slot_position: 'blog_mid_2', empty: '' }
    );

    expect(slot.setTargeting).toHaveBeenCalledTimes(1);
    expect(slot.setTargeting).toHaveBeenCalledWith(
      'slot_position',
      'blog_mid_2'
    );
  });
});
