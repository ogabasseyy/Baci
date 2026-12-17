import { z } from 'zod';
import { jumiaProductManualUpdateStockSchema } from './product-manual-update-stock';

export const jumiaProductManualUpdatePriceSchema =
  jumiaProductManualUpdateStockSchema.extend({
    operation: z.literal('price'),
  });
