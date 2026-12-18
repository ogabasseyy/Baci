import { z } from 'zod';

export const verifierDigest = z.string().regex(/^[a-f0-9]{64}$/);
