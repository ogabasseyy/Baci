import { createContext } from 'react';
import type { SheetTextInput } from '@/components/ui/SheetTextInput';

export const KeyboardSheetInputContext = createContext<
  typeof SheetTextInput | null
>(null);
