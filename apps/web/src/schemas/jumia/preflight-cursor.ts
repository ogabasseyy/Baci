import { Buffer } from 'node:buffer';
import { z } from 'zod';

const MAX_CURSOR_BYTES = 2048;

// An opaque continuation must round-trip as PostgreSQL text, unchanged.
export const jumiaPreflightCursorSchema = z
  .string()
  .refine(
    (value) =>
      value.length <= MAX_CURSOR_BYTES &&
      value.trim().length > 0 &&
      !value.includes('\0') &&
      value.isWellFormed() &&
      Buffer.byteLength(value, 'utf8') <= MAX_CURSOR_BYTES
  );
