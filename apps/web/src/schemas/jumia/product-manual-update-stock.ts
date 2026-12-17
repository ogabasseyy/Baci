import { z } from 'zod';

const uuidSchema = z.uuid().transform((id) => id.toLowerCase());
const minActionKeyLength = 8;
const maxActionKeyLength = 200;

// R2 compares keys verbatim and bounds them with PostgreSQL btrim/char_length:
// reject edge ASCII spaces and count Unicode code points, not UTF-16 units.
const actionKeySchema = z.string().refine((key) => {
  if (
    key.length > maxActionKeyLength * 2 ||
    key.startsWith(' ') ||
    key.endsWith(' ') ||
    key.includes('\0') ||
    !key.isWellFormed()
  ) {
    return false;
  }
  const length = [...key].length;
  return length >= minActionKeyLength && length <= maxActionKeyLength;
}, 'Invalid Jumia action key');

export const jumiaProductManualUpdateStockSchema = z.strictObject({
  integrationId: uuidSchema,
  mappingId: uuidSchema,
  idempotencyKey: actionKeySchema,
});
