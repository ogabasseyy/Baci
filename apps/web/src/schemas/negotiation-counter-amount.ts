import { negotiationCounterAmountLimits } from '@baci/shared/constants';
import { z } from 'zod';

export const negotiationCounterAmount = z
  .number()
  .finite()
  .positive()
  .max(negotiationCounterAmountLimits.maxAmount)
  .multipleOf(10 ** -negotiationCounterAmountLimits.fractionDigits);
