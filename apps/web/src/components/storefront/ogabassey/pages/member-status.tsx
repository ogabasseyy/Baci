'use client';

import {
  Check,
  Crown,
  Gift,
  Loader2,
  Star,
  TrendingUp,
  UserCheck,
} from 'lucide-react';
import type React from 'react';

import { useCustomerAuth } from '@/contexts/customer-auth-context';
import { useLoyalty } from '@/hooks/use-loyalty';
import { useMerchantSafe } from '@/hooks/use-merchant-client';

import { getMemberStatusLadder } from './member-status-ladder';

export const OgabasseyV2MemberStatus: React.FC = () => {
  const { customer, isLoading: isAuthLoading } = useCustomerAuth();
  const { merchant } = useMerchantSafe() || {};
  const {
    pointsBalance,
    data: loyaltyData,
    loading: isLoyaltyLoading,
  } = useLoyalty(merchant?.id, customer?.id);

  const isLoading = isAuthLoading || isLoyaltyLoading;

  const {
    tiers,
    currentTierIndex,
    currentTier,
    nextTier,
    pointsToNext,
    progress,
  } = getMemberStatusLadder(loyaltyData, pointsBalance);

  if (isLoading) {
    return (
      <div className="min-h-72 bg-store-background flex items-center justify-center">
        <p
          className="flex items-center gap-3 text-store-background-text"
          role="status"
        >
          <Loader2
            className="motion-safe:animate-spin"
            size={24}
            aria-hidden="true"
          />{' '}
          Loading member status…
        </p>
      </div>
    );
  }

  // Get settings or defaults
  const settings = loyaltyData?.settings || {
    points_per_naira: 0.001, // Default: 1 point per 1000 naira
    referral_bonus_referrer: 5000,
  };

  const spendPerPoint = Math.round(1 / (settings.points_per_naira || 0.001));

  return (
    <div className="min-h-[65vh] bg-store-background text-store-background-text pb-24 pt-8 md:pb-16 md:pt-14">
      <div className="mx-auto w-full max-w-6xl px-4 sm:px-6">
        <header className="mb-8">
          <h1 className="text-3xl font-bold tracking-tight sm:text-5xl">
            Member Status
          </h1>
          <p className="mt-3 text-store-background-text/75">
            See your points, membership benefits, and progress toward the next
            tier.
          </p>
        </header>

        {/* Current Tier Card */}
        <div
          className={`bg-linear-to-r ${currentTier.color} relative mb-8 overflow-hidden rounded-3xl p-6 text-white sm:p-9`}
        >
          <div
            aria-hidden="true"
            className="absolute top-0 right-0 p-8 opacity-10"
          >
            <Crown size={120} />
          </div>

          <div className="relative z-10">
            <div className="flex items-center gap-2 mb-2">
              <span className="rounded-full border border-white/30 bg-black/25 px-3 py-1 text-xs font-bold text-white">
                {currentTier.name} Member
              </span>
            </div>
            <h2 className="mb-1 break-words text-2xl font-bold sm:text-3xl">
              {customer
                ? `${customer.first_name || ''} ${customer.last_name || ''}`.trim() ||
                  customer.email
                : 'Welcome'}
            </h2>
            <p className="text-white/90 text-sm mb-6 font-medium">
              {pointsBalance.toLocaleString()} Points Collected
            </p>

            {/* Progress Bar */}
            {nextTier ? (
              <div>
                <div className="flex justify-between text-xs font-bold uppercase tracking-wider text-white/85 mb-2">
                  <span>Current: {currentTier.name}</span>
                  <span>Next: {nextTier.name}</span>
                </div>
                <div
                  role="progressbar"
                  aria-label={`Progress toward ${nextTier.name}`}
                  aria-valuenow={Math.round(progress)}
                  className="mb-2 h-3 overflow-hidden rounded-full border border-white/30 bg-black/25"
                >
                  <div
                    className="h-full bg-white/90 rounded-full"
                    style={{ width: `${progress}%` }}
                  />
                </div>
                <p className="text-right text-xs text-white/80 font-medium">
                  {pointsToNext.toLocaleString()} points to level up
                </p>
              </div>
            ) : (
              <div className="mt-4 p-3 bg-white/10 rounded-lg border border-white/20">
                <p className="text-sm font-bold flex items-center gap-2">
                  <Star className="fill-current text-yellow-400" />
                  You&apos;ve reached the top!
                </p>
              </div>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          {/* Left: How to Move Up */}
          <div className="lg:col-span-7 space-y-6">
            <h2 className="font-bold text-lg text-store-background-text flex items-center gap-2">
              <TrendingUp className="text-store-primary" /> How to Level Up
            </h2>

            <div className="bg-(--ogabassey-surface) rounded-2xl p-6 shadow-sm border border-store-border">
              <div className="space-y-6">
                <div className="flex gap-4">
                  <div className="size-10 bg-blue-50 text-blue-600 rounded-full flex items-center justify-center shrink-0">
                    <Gift size={20} />
                  </div>
                  <div>
                    <h3 className="font-bold text-store-background-text text-sm">
                      Shop & Earn
                    </h3>
                    <p className="text-xs text-store-background-text/75 mb-2">
                      Earn 1 point for every ₦{spendPerPoint.toLocaleString()}{' '}
                      spent on any product.
                    </p>
                    {nextTier && (
                      <div className="bg-(--ogabassey-surface-muted) p-2 rounded-lg border border-store-border inline-block">
                        <span className="text-xs font-bold text-store-background-text/85">
                          Next Target: Spend ₦
                          {(pointsToNext * spendPerPoint).toLocaleString()}
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex gap-4">
                  <div className="size-10 bg-green-50 text-green-600 rounded-full flex items-center justify-center shrink-0">
                    <UserCheck size={20} />
                  </div>
                  <div>
                    <h3 className="font-bold text-store-background-text text-sm">
                      Refer a Friend
                    </h3>
                    <p className="text-xs text-store-background-text/75 mb-2">
                      Earn {settings.referral_bonus_referrer.toLocaleString()}{' '}
                      points when a friend makes their first purchase over
                      ₦100k.
                    </p>
                    {loyaltyData?.referral_code && (
                      <p className="text-sm font-semibold">
                        Your referral code:{' '}
                        <span className="font-mono">
                          {loyaltyData.referral_code}
                        </span>
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex gap-4">
                  <div className="size-10 bg-purple-50 text-purple-600 rounded-full flex items-center justify-center shrink-0">
                    <Star size={20} />
                  </div>
                  <div>
                    <h3 className="font-bold text-store-background-text text-sm">
                      Write Reviews
                    </h3>
                    <p className="text-xs text-store-background-text/75 mb-2">
                      Earn 500 points for every verified purchase review with
                      photos.
                    </p>
                  </div>
                </div>
              </div>
            </div>

            {/* Current Benefits */}
            <h2 className="font-bold text-lg text-store-background-text mt-8 mb-4">
              Your {currentTier.name} Benefits
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {currentTier.benefits.length === 0 && (
                <p className="text-sm text-store-background-text/75">
                  This tier has no listed benefits.
                </p>
              )}
              {currentTier.benefits.map((benefit) => (
                <div
                  key={benefit}
                  className="bg-(--ogabassey-surface) p-4 rounded-xl border border-store-border flex items-center gap-3 shadow-sm"
                >
                  <Check size={16} className="text-green-600" strokeWidth={3} />
                  <span className="text-sm font-medium text-store-background-text/85">
                    {benefit}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Right: Tier Roadmap */}
          <div className="lg:col-span-5">
            <h2 className="font-bold text-lg text-store-background-text mb-4">
              Membership Tiers
            </h2>
            <div className="bg-(--ogabassey-surface) rounded-2xl shadow-sm border border-store-border overflow-hidden">
              {tiers.map((tier, index) => {
                const isUnlocked = index <= currentTierIndex;
                const isNext = tier.id === nextTier?.id;

                return (
                  <div
                    key={tier.id}
                    className={`p-5 border-b border-store-border last:border-0 relative ${isUnlocked ? 'bg-(--ogabassey-surface)' : 'bg-(--ogabassey-surface-muted)'}`}
                  >
                    {isUnlocked && (
                      <div className="absolute right-5 top-5 text-green-600">
                        <Check size={20} strokeWidth={3} />
                      </div>
                    )}

                    <div className="flex items-center gap-3 mb-2">
                      <div
                        className={`w-3 h-3 rounded-full bg-linear-to-br ${tier.color}`}
                      />
                      <h3
                        className={`font-bold ${isUnlocked ? 'text-store-background-text' : 'text-store-background-text/75'}`}
                      >
                        {tier.name}
                      </h3>
                      {isNext && (
                        <span className="bg-store-primary/10 text-store-primary text-[10px] font-bold px-2 py-0.5 rounded-full">
                          Next Goal
                        </span>
                      )}
                    </div>

                    <p className="text-xs text-store-background-text/75 mb-3 font-medium uppercase tracking-wide">
                      {tier.minPoints.toLocaleString()} Points
                    </p>

                    <ul className="space-y-2">
                      {tier.benefits.map((benefit) => (
                        <li
                          key={benefit}
                          className="flex items-start gap-2 text-sm text-store-background-text/75"
                        >
                          <span className="mt-0.5 size-1 rounded-full bg-store-background-text/55 shrink-0" />
                          {benefit}
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
