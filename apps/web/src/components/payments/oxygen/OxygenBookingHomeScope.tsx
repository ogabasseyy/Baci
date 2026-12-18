'use client';

import { type ReactNode, useState } from 'react';
import { OxygenBookingHomeContext } from './oxygen-booking-home-context';
import type { ResidentialAddress } from './oxygen-residential-address';

export function OxygenBookingHomeScope({ children }: { children: ReactNode }) {
  const state = useState<ResidentialAddress>();
  return (
    <OxygenBookingHomeContext.Provider value={state}>
      {children}
    </OxygenBookingHomeContext.Provider>
  );
}
