import 'server-only';
import { JumiaProductsResponseSchema } from '@/schemas/jumia/catalog';
import {
  JUMIA_HISTORY_MAX_ROWS,
  type JumiaHistoryLifecycleScope,
  JumiaHistoryLifecycleScopeSchema,
  type JumiaHistoryProductSnapshot,
} from '@/schemas/jumia/history-lifecycle';
import {
  JUMIA_HISTORY_MAX_DECODED_BYTES,
  JUMIA_HISTORY_MAX_PAGES,
  type JumiaHistoryObservationProgress,
  JumiaHistoryObservationProgressSchema,
} from '@/schemas/jumia/history-observation';
import { jumiaPreflightCursorSchema } from '@/schemas/jumia/preflight-cursor';
import { parseBoundedUniqueJumiaJson } from './jumia-bounded-unique-json';
import {
  countJumiaHistoryRows,
  inspectJumiaHistoryLifecycle,
  type JumiaHistoryLifecycleListing,
  snapshotJumiaHistoryProducts,
} from './jumia-history-lifecycle';
import {
  createJumiaHistoryReadFence,
  type JumiaHistoryPageReader,
  readJumiaHistoryPage,
} from './jumia-history-observation-read';

export type { JumiaHistoryObservationProgress } from '@/schemas/jumia/history-observation';
export type {
  JumiaHistoryGetPermit,
  JumiaHistoryPageReader,
  JumiaHistoryPageReadRequest,
} from './jumia-history-observation-read';

const MAX_GETS_PER_STEP = 10;
const MAX_STEP_MS = 10_000;
const MAX_TRAVERSAL_AGE_MS = 60_000;
const SAVED = 'Saved, unverified';
const UNAVAILABLE = Object.freeze({
  kind: 'unavailable',
  evidence: SAVED,
} as const);

type Resume = Readonly<{
  /** Cursor independently pinned by the server to the previously issued checkpoint. */
  expectedCursor: string;
  /** Load from authenticated, scope-bound server storage, never request input. */
  savedProgress: unknown;
}>;

export type JumiaHistoryObservationInput = Readonly<{
  /** Resolve from the trusted history record, not raw request identity. */
  expected: Readonly<JumiaHistoryLifecycleScope>;
  /** Trusted creation evidence for this exact product; not merely found or submitted. */
  knownCreatedProduct: boolean;
  /** Absolute Unix time in milliseconds; this step may clamp it further. */
  deadline: number;
  signal: AbortSignal;
  readPage: JumiaHistoryPageReader;
  resume?: Resume;
}>;

export type JumiaHistoryObservationResult =
  | typeof UNAVAILABLE
  | Readonly<{
      kind: 'incomplete';
      evidence: typeof SAVED;
      progress: JumiaHistoryObservationProgress;
    }>
  | Readonly<{ kind: 'complete'; evidence: typeof SAVED; live: false }>
  | Readonly<{
      kind: 'complete';
      evidence: 'Fresh exact listing';
      listing: JumiaHistoryLifecycleListing;
      live: boolean;
    }>;

type Traversal = {
  startedAt: number;
  cursor: string | null;
  tokens: string[];
  bytes: number;
  products: JumiaHistoryProductSnapshot[];
};

function startOrResume(
  resume: Resume | undefined,
  scope: JumiaHistoryLifecycleScope,
  knownCreatedProduct: boolean,
  now: number
): Traversal | null {
  if (resume === undefined)
    return { startedAt: now, cursor: null, tokens: [], bytes: 0, products: [] };
  if (
    !resume ||
    !jumiaPreflightCursorSchema.safeParse(resume.expectedCursor).success
  )
    return null;
  const state = resume.savedProgress;
  if (
    !record(state) ||
    !Array.isArray(state.tokens) ||
    state.tokens.length >= JUMIA_HISTORY_MAX_PAGES ||
    countJumiaHistoryRows(state.products) === null
  )
    return null;
  const parsed = JumiaHistoryObservationProgressSchema.safeParse(state);
  if (!parsed.success) return null;
  const saved = parsed.data;
  if (
    saved.cursor !== resume.expectedCursor ||
    saved.tokens.at(-1) !== saved.cursor ||
    new Set(saved.tokens).size !== saved.tokens.length ||
    saved.bytes < saved.tokens.length ||
    saved.startedAt > now ||
    now - saved.startedAt >= MAX_TRAVERSAL_AGE_MS ||
    saved.knownCreatedProduct !== knownCreatedProduct ||
    Object.entries(scope).some(
      ([key, value]) => saved.scope[key as keyof typeof scope] !== value
    ) ||
    inspectJumiaHistoryLifecycle(saved.products).kind === 'invalid'
  )
    return null;
  return saved;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parsePage(bytes: Uint8Array, remainingRows: number) {
  try {
    const decoded = parseBoundedUniqueJumiaJson(
      new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    );
    const body = decoded?.body;
    if (!record(body)) return null;
    const rows = countJumiaHistoryRows(body.products);
    if (rows === null || rows > remainingRows) return null;
    const parsed = JumiaProductsResponseSchema.safeParse(body);
    if (!parsed.success) return null;
    const { isLastPage, nextToken, products } = parsed.data;
    if (
      isLastPage
        ? nextToken !== null
        : !jumiaPreflightCursorSchema.safeParse(nextToken).success
    )
      return null;
    return {
      nextToken,
      rows,
      products: snapshotJumiaHistoryProducts(products),
    };
  } catch {
    return null;
  }
}

/**
 * One finite observation step per outer request. Only a complete, contiguous
 * exact-match traversal can label returned listing evidence fresh. `live: false`
 * is not absence proof. No result grants write authority or settles controls.
 */
export async function stepJumiaHistoryObservation(
  input: JumiaHistoryObservationInput
): Promise<JumiaHistoryObservationResult> {
  const { deadline, knownCreatedProduct, readPage, resume, signal } = input;
  const parsed = JumiaHistoryLifecycleScopeSchema.safeParse(input.expected);
  const now = Date.now();
  if (
    !parsed.success ||
    typeof knownCreatedProduct !== 'boolean' ||
    typeof readPage !== 'function' ||
    !(signal instanceof AbortSignal) ||
    signal.aborted ||
    !Number.isSafeInteger(deadline) ||
    deadline <= now
  )
    return UNAVAILABLE;

  const scope = Object.freeze(parsed.data);
  const state = startOrResume(resume, scope, knownCreatedProduct, now);
  if (!state) return UNAVAILABLE;
  const effectiveDeadline = Math.min(
    deadline,
    now + MAX_STEP_MS,
    state.startedAt + MAX_TRAVERSAL_AGE_MS
  );
  const fence = createJumiaHistoryReadFence(signal, effectiveDeadline, now);
  let gets = 0;
  let rows = countJumiaHistoryRows(state.products) ?? JUMIA_HISTORY_MAX_ROWS;
  const admit = () => {
    if (gets >= MAX_GETS_PER_STEP) return false;
    gets++;
    return true;
  };
  const pause = (): JumiaHistoryObservationResult => {
    if (
      signal.aborted ||
      state.cursor === null ||
      Date.now() >= state.startedAt + MAX_TRAVERSAL_AGE_MS ||
      state.bytes >= JUMIA_HISTORY_MAX_DECODED_BYTES
    )
      return UNAVAILABLE;
    return {
      kind: 'incomplete',
      evidence: SAVED,
      progress: {
        ...state,
        cursor: state.cursor,
        scope,
        version: 1,
        knownCreatedProduct,
      },
    };
  };

  try {
    while (gets < MAX_GETS_PER_STEP && fence.open()) {
      const read = await readJumiaHistoryPage(
        readPage,
        {
          scope,
          query: Object.freeze({
            shopId: scope.shopId,
            sellerSku: scope.sellerSku,
            cursor: state.cursor,
          }),
          deadline: effectiveDeadline,
          signal: fence.signal,
          maxDecodedBytes: JUMIA_HISTORY_MAX_DECODED_BYTES - state.bytes,
        },
        admit,
        fence.open,
        (spent) => {
          state.bytes += spent;
        }
      );
      if (!fence.open()) return pause();
      if (!read) return UNAVAILABLE;
      const page = parsePage(read.bytes, JUMIA_HISTORY_MAX_ROWS - rows);
      if (!page || !fence.open()) return UNAVAILABLE;

      state.products.push(...page.products);
      rows += page.rows;
      const checked = inspectJumiaHistoryLifecycle(
        state.products,
        page.nextToken === null ? scope : undefined
      );
      if (checked.kind === 'invalid' || !fence.open()) return UNAVAILABLE;
      if (page.nextToken === null) {
        if (checked.kind !== 'matched')
          return { kind: 'complete', evidence: SAVED, live: false };
        const { listing } = checked;
        return {
          kind: 'complete',
          evidence: 'Fresh exact listing',
          listing,
          live:
            knownCreatedProduct &&
            listing.clientListing === 'active' &&
            listing.visibility === 'visible' &&
            listing.qc === 'approved',
        };
      }
      if (
        state.tokens.includes(page.nextToken) ||
        state.tokens.length + 1 >= JUMIA_HISTORY_MAX_PAGES ||
        state.bytes >= JUMIA_HISTORY_MAX_DECODED_BYTES
      )
        return UNAVAILABLE;
      state.tokens.push(page.nextToken);
      state.cursor = page.nextToken;
    }

    return pause();
  } finally {
    fence.close();
  }
}
