import 'server-only';
import {
  discardJumiaPreflightBody,
  readBoundedJumiaPreflightText,
} from './jumia-preflight-bounded-json';
import { isStockWorkUuid } from './web-stock-sync-send';

const CREATED_RECEIPT =
  /^[ \t\r\n]*\{[ \t\r\n]*"feedId"[ \t\r\n]*:[ \t\r\n]*"([a-f0-9-]{36})"[ \t\r\n]*\}[ \t\r\n]*$/u;

export function isJumiaStockWireId(id: unknown): id is string {
  return isStockWorkUuid(id) && id !== 'ffffffff-ffff-ffff-ffff-ffffffffffff';
}

export async function readCreatedStockReceipt(
  response: Response,
  url: string,
  signal: AbortSignal,
  remaining: () => number
): Promise<{ feedId: string } | null> {
  if (
    response.status !== 201 ||
    response.redirected ||
    (response.url && response.url !== url) ||
    response.headers.has('content-range') ||
    response.headers
      .get('content-type')
      ?.split(';')[0]
      ?.trim()
      .toLowerCase() !== 'application/json'
  ) {
    discardJumiaPreflightBody(response.body);
    return null;
  }
  const receipt = await readBoundedJumiaPreflightText(
    response,
    signal,
    remaining
  );
  // Only the documented singleton JSON envelope is evidence. Match the
  // bounded original text so two conflicting feed IDs can't collapse.
  const feedId =
    receipt.kind === 'read'
      ? CREATED_RECEIPT.exec(receipt.text)?.[1]
      : undefined;
  return !signal.aborted && remaining() && isJumiaStockWireId(feedId)
    ? { feedId }
    : null;
}
