import {
  MAX_NEGOTIATION_COUNTER_AMOUNT,
  NEGOTIATION_COUNTER_FRACTION_DIGITS,
} from '@baci/shared/constants';
import { z } from 'zod';

export const negotiationCounterAmount = z
  .number()
  .finite()
  .positive()
  .max(MAX_NEGOTIATION_COUNTER_AMOUNT)
  .multipleOf(10 ** -NEGOTIATION_COUNTER_FRACTION_DIGITS);
