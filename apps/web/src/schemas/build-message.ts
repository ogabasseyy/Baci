import { z } from 'zod';
import { verifierEnvelope } from './verifier-envelope';
import { verifierReceipt } from './verifier-receipt';

export const buildMessage = z.strictObject({
  ...verifierEnvelope,
  ...verifierReceipt.shape,
});
