import { z } from 'zod';

export const verifiedSourcesSchema = z.array(z.string().max(240)).min(1).max(2);
