import type { LoyaltyData } from '@/lib/loyalty-data-client';
import { getLoyaltyTierInfo } from '@/lib/loyalty-tier-info';

const DEFAULT_MEMBER_TIERS = [
  {
    id: 'bronze',
    name: 'Bronze',
    minPoints: 0,
    color: 'from-orange-700 to-orange-900',
    benefits: ['Standard Delivery', 'Member-only Newsletter'],
  },
  {
    id: 'silver',
    name: 'Silver',
    minPoints: 10000,
    color: 'from-slate-700 to-slate-900',
    benefits: ['2% Discount on Accessories', 'Birthday Gift'],
  },
  {
    id: 'gold',
    name: 'Gold',
    minPoints: 50000,
    color: 'from-amber-800 to-amber-950',
    benefits: [
      'Free Delivery > ₦500k',
      'Early Access to Sales',
      'Priority Support',
    ],
  },
  {
    id: 'platinum',
    name: 'Platinum',
    minPoints: 100000,
    color: 'from-cyan-700 to-blue-900',
    benefits: [
      '5% Discount on Accessories',
      'Extended Warranty (+3 Months)',
      'Skip the Queue',
    ],
  },
  {
    id: 'diamond',
    name: 'Diamond',
    minPoints: 500000,
    color: 'from-purple-900 to-black',
    benefits: [
      'Dedicated Account Manager',
      'Same-day Delivery',
      'Exclusive Event Invites',
      'Wholesale Pricing',
    ],
  },
];

export function getMemberStatusLadder(
  loyaltyData: LoyaltyData | null,
  pointsBalance: number
) {
  const configuredTiers = loyaltyData?.tiers;
  if (loyaltyData && configuredTiers?.length) {
    const tiers = configuredTiers
      .toSorted((first, second) => first.minPoints - second.minPoints)
      .map((tier) => {
        const id = tier.name.toLowerCase();
        const legacyTier = DEFAULT_MEMBER_TIERS.find(
          (candidate) => candidate.id === id
        );
        return {
          id,
          name:
            legacyTier?.name ??
            (id === 'vip'
              ? 'VIP'
              : tier.name.charAt(0).toUpperCase() + tier.name.slice(1)),
          minPoints: tier.minPoints,
          color: legacyTier?.color ?? 'from-slate-700 to-slate-900',
          benefits: getLoyaltyTierInfo(configuredTiers, id).benefits,
        };
      });
    const currentTierIndex = Math.max(
      0,
      tiers.findIndex((tier) => tier.id === loyaltyData.tier.toLowerCase())
    );
    return {
      tiers,
      currentTierIndex,
      currentTier: tiers[currentTierIndex],
      nextTier: tiers.find(
        (tier) => tier.id === loyaltyData.next_tier?.toLowerCase()
      ),
      pointsToNext: loyaltyData.points_to_next_tier,
      progress: loyaltyData.tier_progress,
    };
  }

  const tiers = DEFAULT_MEMBER_TIERS;
  const currentTierIndex = Math.max(
    0,
    tiers.findLastIndex((tier) => pointsBalance >= tier.minPoints)
  );
  const currentTier = tiers[currentTierIndex];
  const nextTier = tiers[currentTierIndex + 1];
  const pointsToNext = nextTier ? nextTier.minPoints - pointsBalance : 0;
  const progress = nextTier
    ? (1 - pointsToNext / (nextTier.minPoints - currentTier.minPoints)) * 100
    : 100;
  return {
    tiers,
    currentTierIndex,
    currentTier,
    nextTier,
    pointsToNext,
    progress: Math.min(100, Math.max(0, progress)),
  };
}
