import { describe, expect, it } from 'vitest';
import type { LoyaltyData } from '@/lib/loyalty-data-client';
import { getMemberStatusLadder } from './member-status-ladder';

function createLoyaltyData(overrides: Partial<LoyaltyData> = {}): LoyaltyData {
  return {
    enrolled: true,
    lifetime_points: 15000,
    next_tier: 'gold',
    points_balance: 15000,
    points_to_next_tier: 35000,
    referral_code: 'REF123',
    tier: 'silver',
    tier_progress: 40,
    tier_thresholds: {
      bronze: 0,
      silver: 10000,
      gold: 50000,
      vip: 200000,
    },
    available_rewards: [],
    redeemable_rewards: [],
    recent_transactions: [],
    settings: {
      points_per_naira: 1,
      naira_per_point: 1,
      welcome_bonus: 0,
      referral_bonus_referrer: 0,
      referral_bonus_referee: 0,
    },
    tiers: [
      {
        minPoints: 50000,
        multiplier: 2,
        name: 'Gold',
        perks: ['free_shipping'],
      },
      { minPoints: 0, multiplier: 1, name: 'Bronze', perks: [] },
      {
        minPoints: 10000,
        multiplier: 1.5,
        name: 'Silver',
        perks: ['early_access'],
      },
      { minPoints: 200000, multiplier: 3, name: 'VIP', perks: ['concierge'] },
    ],
    ...overrides,
  };
}

describe('getMemberStatusLadder', () => {
  it('sorts merchant-configured tiers by minPoints and resolves current/next tier', () => {
    const ladder = getMemberStatusLadder(createLoyaltyData(), 15000);

    expect(ladder.tiers.map((tier) => tier.name)).toEqual([
      'Bronze',
      'Silver',
      'Gold',
      'VIP',
    ]);
    expect(ladder.currentTierIndex).toBe(1);
    expect(ladder.currentTier.id).toBe('silver');
    expect(ladder.currentTier.benefits).toEqual([
      'Earn 1.5x points',
      'Early access to sales',
    ]);
    expect(ladder.nextTier?.id).toBe('gold');
    expect(ladder.tiers[3].color).toBe('from-slate-700 to-slate-900');
    expect(ladder.tiers[3].benefits).toEqual(['Earn 3x points', 'Concierge']);
    expect(ladder.pointsToNext).toBe(35000);
    expect(ladder.progress).toBe(40);
  });

  it('falls back to index 0 when loyaltyData.tier is missing from configured tiers', () => {
    const ladder = getMemberStatusLadder(
      createLoyaltyData({ next_tier: null, tier: 'nonexistent' }),
      500
    );

    expect(ladder.currentTierIndex).toBe(0);
    expect(ladder.currentTier.id).toBe('bronze');
    expect(ladder.nextTier).toBeUndefined();
  });

  it('uses default member tiers when loyaltyData is null or has empty tiers', () => {
    const silverLadder = getMemberStatusLadder(null, 30000);
    expect(silverLadder.currentTier.id).toBe('silver');
    expect(silverLadder.nextTier?.id).toBe('gold');
    expect(silverLadder.pointsToNext).toBe(20000);
    expect(silverLadder.progress).toBe(50);

    const diamondLadder = getMemberStatusLadder(
      createLoyaltyData({ tiers: [] }),
      750000
    );
    expect(diamondLadder.currentTier.id).toBe('diamond');
    expect(diamondLadder.nextTier).toBeUndefined();
    expect(diamondLadder.pointsToNext).toBe(0);
    expect(diamondLadder.progress).toBe(100);

    const negativePoints = getMemberStatusLadder(null, -500);
    expect(negativePoints.currentTier.id).toBe('bronze');
    expect(negativePoints.progress).toBe(0);
  });
});
