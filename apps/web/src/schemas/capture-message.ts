import { z } from 'zod';
import { captureSelection } from './capture-selection';
import { verifierEnvelope } from './verifier-envelope';

export const captureMessage = z.strictObject({
  ...verifierEnvelope,
  merchantId: z.uuid(),
  ...captureSelection.shape,
});
