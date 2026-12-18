import 'server-only';

import { evaluateSellerSkuPage } from './evaluate-seller-sku-page';

type LookupScope = Readonly<{
  // Worker-minted identity for the full exact scope AND this traversal run.
  bindingId: string;
  shopId: string;
  sellerSku: string;
}>;

type LookupCheckpoint = Readonly<{
  scope: LookupScope;
  pageCap: number;
  successfulPages: number;
  expectedCursor: string | null;
  // Ordered tokens issued by prior pages, including the next request cursor.
  tokenHistory: readonly string[];
}>;

type LookupInput =
  | { kind: 'reset'; scope: LookupScope; pageCap: number }
  | { kind: 'defer'; scope: LookupScope; checkpoint: LookupCheckpoint }
  | {
      kind: 'page';
      scope: LookupScope;
      checkpoint: LookupCheckpoint;
      request: { scope: LookupScope; cursor: string | null };
      body: unknown;
    };

type LookupResult =
  | { status: 'pending'; checkpoint: LookupCheckpoint }
  | { status: 'collision' }
  | { status: 'absent' }
  | {
      status: 'inconclusive';
      reason:
        | 'invalid-config'
        | 'invalid-checkpoint'
        | 'checkpoint-mismatch'
        | 'request-mismatch'
        | 'invalid-page'
        | 'page-cap';
    };

const MAX_PAGE_CAP = 1000;

function nonBlank(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function validScope(scope: LookupScope): boolean {
  return (
    !!scope &&
    nonBlank(scope.bindingId) &&
    nonBlank(scope.shopId) &&
    nonBlank(scope.sellerSku)
  );
}

function sameScope(left: LookupScope, right: LookupScope): boolean {
  return (
    left?.bindingId === right.bindingId &&
    left.shopId === right.shopId &&
    left.sellerSku === right.sellerSku
  );
}

function validCap(cap: number): boolean {
  return Number.isInteger(cap) && cap >= 1 && cap <= MAX_PAGE_CAP;
}

function validCheckpoint(
  checkpoint: LookupCheckpoint,
  seenTokens: Set<string>
): boolean {
  if (!checkpoint || !validScope(checkpoint.scope)) return false;
  const { pageCap, successfulPages, expectedCursor, tokenHistory } = checkpoint;
  if (
    !validCap(pageCap) ||
    !Number.isInteger(successfulPages) ||
    successfulPages < 0 ||
    successfulPages >= pageCap ||
    !Array.isArray(tokenHistory) ||
    tokenHistory.length !== successfulPages
  ) {
    return false;
  }

  for (const token of tokenHistory) {
    if (!nonBlank(token) || seenTokens.has(token)) return false;
    seenTokens.add(token);
  }
  return (
    expectedCursor ===
    (successfulPages === 0 ? null : tokenHistory[successfulPages - 1])
  );
}

/**
 * Pure transition for worker-owned evidence. Bind the lookup to the full
 * immutable scope (item/source, authorized connection and exact query) and
 * mint a fresh binding on every reset. Request metadata must be captured at
 * dispatch, not read from the response or relabeled on completion.
 * The worker still owns trusted persistence and a compare-and-set against the
 * current scope, claim and checkpoint for every transition, including terminal
 * results. Quota denial, timeout and no response are deferrals, not pages.
 */
export function advanceSellerSkuLookup(input: LookupInput): LookupResult {
  if (!validScope(input.scope)) {
    return { status: 'inconclusive', reason: 'invalid-config' };
  }
  if (input.kind === 'reset') {
    if (!validCap(input.pageCap)) {
      return { status: 'inconclusive', reason: 'invalid-config' };
    }
    return {
      status: 'pending',
      checkpoint: {
        scope: { ...input.scope },
        pageCap: input.pageCap,
        successfulPages: 0,
        expectedCursor: null,
        tokenHistory: [],
      },
    };
  }

  const { checkpoint, scope } = input;
  const seenTokens = new Set<string>();
  if (!validCheckpoint(checkpoint, seenTokens)) {
    return { status: 'inconclusive', reason: 'invalid-checkpoint' };
  }
  if (!sameScope(checkpoint.scope, scope)) {
    return { status: 'inconclusive', reason: 'checkpoint-mismatch' };
  }
  if (input.kind === 'defer') return { status: 'pending', checkpoint };
  if (
    !input.request ||
    !sameScope(input.request.scope, scope) ||
    input.request.cursor !== checkpoint.expectedCursor
  ) {
    return { status: 'inconclusive', reason: 'request-mismatch' };
  }

  const decision = evaluateSellerSkuPage(input.body, { ...scope, seenTokens });
  switch (decision.status) {
    case 'found':
      return { status: 'collision' };
    case 'exhausted':
      return { status: 'absent' };
    case 'inconclusive':
      return { status: 'inconclusive', reason: 'invalid-page' };
    case 'continue': {
      const successfulPages = checkpoint.successfulPages + 1;
      if (successfulPages >= checkpoint.pageCap) {
        return { status: 'inconclusive', reason: 'page-cap' };
      }
      return {
        status: 'pending',
        checkpoint: {
          ...checkpoint,
          successfulPages,
          expectedCursor: decision.nextToken,
          tokenHistory: [...checkpoint.tokenHistory, decision.nextToken],
        },
      };
    }
  }
}
