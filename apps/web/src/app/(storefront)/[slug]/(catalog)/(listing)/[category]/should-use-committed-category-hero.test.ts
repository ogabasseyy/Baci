import { describe, expect, it } from 'vitest';
import { shouldUseCommittedCategoryHero } from './should-use-committed-category-hero';

describe('shouldUseCommittedCategoryHero', () => {
  it('returns true for unfiltered page-1 static Ogabassey category requests', () => {
    expect(
      shouldUseCommittedCategoryHero({
        slug: 'ogabassey.com',
        emitStaticQuerySeoTags: true,
      })
    ).toBe(true);

    expect(
      shouldUseCommittedCategoryHero({
        slug: 'ogabassey',
        pageParam: '1',
        emitStaticQuerySeoTags: true,
      })
    ).toBe(true);
  });

  it('returns false when paginated or filtered by graphics', () => {
    expect(
      shouldUseCommittedCategoryHero({
        slug: 'ogabassey.com',
        pageParam: '2',
        emitStaticQuerySeoTags: true,
      })
    ).toBe(false);

    expect(
      shouldUseCommittedCategoryHero({
        slug: 'ogabassey.com',
        graphicsParam: 'rtx-4060',
        emitStaticQuerySeoTags: true,
      })
    ).toBe(false);
  });

  it('returns false for collections, curated hubs, secondary headings, and non-static tenants', () => {
    expect(
      shouldUseCommittedCategoryHero({
        slug: 'ogabassey.com',
        isCollection: true,
        emitStaticQuerySeoTags: true,
      })
    ).toBe(false);

    expect(
      shouldUseCommittedCategoryHero({
        slug: 'ogabassey.com',
        emitStaticQuerySeoTags: false,
      })
    ).toBe(false);

    expect(
      shouldUseCommittedCategoryHero({
        slug: 'ogabassey.com',
        trustedGraphics: true,
        emitStaticQuerySeoTags: true,
      })
    ).toBe(false);

    expect(
      shouldUseCommittedCategoryHero({
        slug: 'ogabassey.com',
        titleHeading: 'h2',
        emitStaticQuerySeoTags: true,
      })
    ).toBe(false);

    expect(
      shouldUseCommittedCategoryHero({
        slug: 'other-store',
        emitStaticQuerySeoTags: true,
      })
    ).toBe(false);
  });
});
