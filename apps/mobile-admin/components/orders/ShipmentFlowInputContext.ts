import { createContext } from 'react';
import type { SheetTextInput } from '@/components/ui/SheetTextInput';

export const ShipmentFlowInputContext = createContext<
  typeof SheetTextInput | null
>(null);
