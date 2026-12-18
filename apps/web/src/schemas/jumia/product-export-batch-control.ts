import { Buffer } from 'node:buffer';
import { z } from 'zod';

const uuidSchema = z.uuid().transform((id) => id.toLowerCase());
const timestampSchema = z.iso
  .datetime({ offset: true })
  .refine((timestamp) => !/\.\d{7}/.test(timestamp))
  // Zod allows wider ISO offsets than PostgreSQL's numeric timezone parser.
  .refine((timestamp) => /(?:Z|[+-](?:0\d|1[0-5]):[0-5]\d)$/.test(timestamp));
const cursorTokenSchema = z
  .string()
  .min(1)
  .max(256)
  .regex(/^[A-Za-z0-9_-]+$/);
const cursorWireSchema = z.union([
  z.tuple([
    z.literal(1),
    z.literal('list'),
    uuidSchema,
    timestampSchema,
    uuidSchema,
  ]),
  z.tuple([
    z.literal(1),
    z.enum(['item', 'feed']),
    uuidSchema,
    uuidSchema,
    timestampSchema,
    uuidSchema,
  ]),
]);

type CursorScope =
  | { kind: 'list'; merchantId: string }
  | { kind: 'item' | 'feed'; merchantId: string; batchId: string };

type CursorPosition = { createdAt: string; id: string };

function encodeCursorWire(wire: z.output<typeof cursorWireSchema>): string {
  return Buffer.from(JSON.stringify(wire), 'utf8').toString('base64url');
}

export function encodeJumiaProductExportBatchCursor(
  scope: CursorScope,
  { createdAt, id }: CursorPosition
): string {
  const wire =
    scope.kind === 'list'
      ? [1, scope.kind, scope.merchantId, createdAt, id]
      : [1, scope.kind, scope.merchantId, scope.batchId, createdAt, id];
  return encodeCursorWire(cursorWireSchema.parse(wire));
}

function decodeCursor(
  token: string,
  scope: CursorScope
): CursorPosition | null {
  let wire: unknown;
  try {
    wire = JSON.parse(Buffer.from(token, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  const parsed = cursorWireSchema.safeParse(wire);
  if (!parsed.success || encodeCursorWire(parsed.data) !== token) return null;

  const fields = parsed.data;
  if (fields[1] !== scope.kind || fields[2] !== scope.merchantId.toLowerCase())
    return null;
  if (fields[1] === 'list') return { createdAt: fields[3], id: fields[4] };
  if (scope.kind === 'list' || fields[3] !== scope.batchId.toLowerCase())
    return null;
  return { createdAt: fields[4], id: fields[5] };
}

// A cursor is only a position and scope check; it does not grant access.
// Keep the original timestamp string to preserve database precision.
export function jumiaProductExportBatchCursorSchema(scope: CursorScope) {
  return cursorTokenSchema.transform((token, ctx) => {
    const position = decodeCursor(token, scope);
    if (position) return position;
    ctx.addIssue({ code: 'custom', message: 'Invalid batch cursor' });
    return z.NEVER;
  });
}

const batchPageQuerySchema = z.object({
  merchantId: uuidSchema,
  limit: z
    .string()
    .regex(/^[1-9]\d?$/)
    .transform(Number)
    .pipe(z.number().max(50))
    .default(25),
});

type BatchListQuery = z.output<typeof batchPageQuerySchema> & {
  cursor?: CursorPosition;
};

function queryFields(fields: readonly string[]) {
  return z.instanceof(URLSearchParams).transform((query, ctx) => {
    const values: Record<string, string> = {};
    for (const [field, value] of query) {
      if (!fields.includes(field)) {
        ctx.addIssue({
          code: 'custom',
          path: [field],
          message: 'Unknown query parameter',
        });
        return z.NEVER;
      }
      if (Object.hasOwn(values, field)) {
        ctx.addIssue({
          code: 'custom',
          path: [field],
          message: 'Duplicate query parameter',
        });
        return z.NEVER;
      }
      values[field] = value;
    }
    return values;
  });
}

const commonFields = ['merchantId', 'limit'] as const;

export const jumiaProductExportBatchListQuerySchema = queryFields([
  ...commonFields,
  'cursor',
])
  .pipe(batchPageQuerySchema.extend({ cursor: cursorTokenSchema.optional() }))
  .transform(({ cursor, ...query }, ctx): BatchListQuery => {
    if (cursor === undefined) return query;
    const position = decodeCursor(cursor, {
      kind: 'list',
      merchantId: query.merchantId,
    });
    if (position) return { ...query, cursor: position };
    ctx.addIssue({
      code: 'custom',
      path: ['cursor'],
      message: 'Invalid batch cursor',
    });
    return z.NEVER;
  });

const batchDetailPageQuerySchema = batchPageQuerySchema.extend({
  section: z.enum(['items', 'feeds']).default('items'),
  cursor: cursorTokenSchema.optional(),
  history: z.literal('protected').optional(),
});

type BatchDetailQuery = Omit<
  z.output<typeof batchDetailPageQuerySchema>,
  'cursor'
> & {
  cursor?: CursorPosition;
};

export function jumiaProductExportBatchDetailQuerySchema(batchId: string) {
  return queryFields([...commonFields, 'section', 'cursor', 'history'])
    .pipe(batchDetailPageQuerySchema)
    .transform(({ cursor, ...query }, ctx): BatchDetailQuery => {
      if (cursor === undefined) return query;
      const position = decodeCursor(cursor, {
        kind: query.section === 'items' ? 'item' : 'feed',
        merchantId: query.merchantId,
        batchId,
      });
      if (position) return { ...query, cursor: position };
      ctx.addIssue({
        code: 'custom',
        path: ['cursor'],
        message: 'Invalid batch cursor',
      });
      return z.NEVER;
    });
}

export const jumiaProductExportBatchParamsSchema = z.strictObject({
  batchId: uuidSchema,
});
export const jumiaProductExportBatchCancelBodySchema = z.strictObject({
  merchantId: uuidSchema,
});
