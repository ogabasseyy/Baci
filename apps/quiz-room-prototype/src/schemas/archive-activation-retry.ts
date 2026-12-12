import { z } from 'zod';

export const archiveActivationRetryMsSchema = z
  .int()
  .positive()
  .max(8_640_000_000_000_000);
