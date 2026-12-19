'use client';

import {
  getSantaHolidayState,
  getSantaSavingsEnrollmentPhase,
} from '@baci/shared/lib/santa-holiday';
import { type ReactNode, useEffect, useState } from 'react';
import { subscribeToSantaHolidayClock } from '@/components/storefront/ogabassey/subscribe-to-santa-holiday-clock';
import styles from './ogabassey-holiday-home-banners.module.css';

const statusCopy = {
  upcoming: 'Enrollment opens at midnight on December 7, Lagos time.',
  open: 'Pick a device and save towards it in the Ogabassey app.',
  closed: 'The challenge has ended. You can still view your plan in Wallet.',
};

type SavingsEnrollmentProps = {
  initialLetterPhase?: ReturnType<typeof getSantaHolidayState>['phase'];
  initialPhase: ReturnType<typeof getSantaSavingsEnrollmentPhase>;
  heroTitle: ReactNode;
  heroArt: ReactNode;
  joinSteps: ReactNode;
  children: ReactNode;
};

export function OgabasseySantaSavingsEnrollment({
  initialLetterPhase = 'off',
  initialPhase,
  heroTitle,
  heroArt,
  joinSteps,
  children,
}: SavingsEnrollmentProps) {
  const [phase, setPhase] = useState(initialPhase);
  const [letterPhase, setLetterPhase] = useState(initialLetterPhase);
  const upcoming = phase === 'upcoming';

  useEffect(
    () =>
      subscribeToSantaHolidayClock((now) => {
        setPhase(getSantaSavingsEnrollmentPhase(now));
        setLetterPhase(getSantaHolidayState(now).phase);
      }),
    []
  );

  return (
    <>
      <div
        className={`flex flex-col items-start gap-5 rounded-2xl p-6 sm:flex-row sm:items-center sm:p-8 ${styles.savingsDetailsHero}`}
      >
        <div className="flex-1 space-y-3">
          {heroTitle}
          <p aria-live="polite">{statusCopy[phase]}</p>
        </div>
        {heroArt}
      </div>
      <div className="mt-7 space-y-4">
        {children}
        {phase !== 'closed' && (
          <>
            <h2 className="font-semibold text-xl">
              {upcoming ? 'How to join when enrollment opens' : 'How to join'}
            </h2>
            {joinSteps}
            <p>
              {upcoming
                ? 'New shoppers can join once enrollment opens.'
                : 'New shoppers can join.'}{' '}
              Auto-debit is off for this challenge.
            </p>
          </>
        )}
        {letterPhase !== 'off' && (
          <div className="space-y-2">
            <h2 className="font-semibold text-xl">
              Just want to write to Santa?
            </h2>
            <p>
              You can write without signing in or joining the challenge. In the
              Ogabassey app, tap the floating Santa head and choose “Write a
              letter to Santa” in chat.
            </p>
            <p>
              {letterPhase === 'coming'
                ? 'Tap “Save draft” to keep your letter on this device. From 25 to 31 December, reopen it and tap “Send to Santa”.'
                : 'Write a new letter or open your draft, then tap “Send to Santa” by 31 December, Lagos time.'}
            </p>
          </div>
        )}
      </div>
    </>
  );
}
