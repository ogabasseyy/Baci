import { createContext } from 'react';

export const ShipmentFlowMeasurementsContext = createContext<{
  footerHeight: number;
  setHeaderHeight: (height: number) => void;
  setOptionsHeight: (height: number) => void;
} | null>(null);
