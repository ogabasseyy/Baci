'use client';

import { createContext } from 'react';
import type { ResidentialAddress } from './oxygen-residential-address';

export const OxygenBookingHomeContext = createContext<
  [ResidentialAddress | undefined, (address?: ResidentialAddress) => void]
>([undefined, () => undefined]);
