import { z } from 'zod';

// Matches negotiation_requests.counter_offer (numeric(12,2)).
export const negotiationCounterAmount = z
  .number()
  .finite()
  .positive()
  .max(9999999999.99)
  .multipleOf(0.01);
