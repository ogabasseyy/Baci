import {
  hasPendingCatalogAlternative,
  isCatalogAcknowledgement,
  stripTerminalCatalogAlternative,
} from './fast-catalog-alternative';

const MAX_CONTEXT_MESSAGES = 6;

/** Keep only contiguous customer refinements attached to the nearest search. */
export function resolveCatalogContext(
  messages: string[],
  options: {
    isShopping: (text: string) => boolean;
    isPriceFollowUp: (text: string) => boolean;
    isRefinement: (text: string) => boolean;
    isBoundary: (text: string) => boolean;
    isCompleteSearch?: (text: string) => boolean;
    getContinuationRequest?: (text: string) => {
      refinement?: string;
      matchesAnchor?: (anchor: string) => boolean;
      requiresFreshSearch?: boolean;
    } | null;
  }
): {
  text: string;
  priceFollowUp: boolean;
  requiresFreshSearch?: boolean;
} | null {
  const latest = messages.at(-1)?.trim() ?? '';
  if (!latest || options.isBoundary(latest)) return null;
  const priceFollowUp = options.isPriceFollowUp(latest);
  const continuation = options.getContinuationRequest?.(latest) ?? null;
  const windowStart = Math.max(0, messages.length - MAX_CONTEXT_MESSAGES);
  if (hasPendingCatalogAlternative(messages.slice(windowStart), options))
    return isCatalogAcknowledgement(latest)
      ? null
      : { text: '', priceFollowUp: false, requiresFreshSearch: true };
  const hasPendingFreshSearchBefore = (endIndex: number): boolean => {
    const matches: Array<(anchor: string) => boolean> = [];
    for (let index = endIndex - 1; index >= windowStart; index--) {
      const previous = messages[index].trim();
      if (!previous || options.isBoundary(previous)) return false;
      if (isCatalogAcknowledgement(previous)) continue;
      const prior = options.getContinuationRequest?.(previous);
      if (prior?.requiresFreshSearch) return true;
      if (prior?.matchesAnchor) matches.push(prior.matchesAnchor);
      if (prior) continue;
      if (options.isPriceFollowUp(previous)) continue;
      if (options.isShopping(previous)) {
        if (matches.some((match) => !match(previous))) return true;
        matches.length = 0;
        if (options.isCompleteSearch?.(previous)) return false;
        continue;
      }
      if (!options.isRefinement(previous)) return false;
    }
    return false;
  };
  if (!priceFollowUp && !continuation && options.isShopping(latest)) {
    const requiresFreshSearch =
      hasPendingFreshSearchBefore(messages.length - 1) &&
      !options.isCompleteSearch?.(latest);
    return {
      text: stripTerminalCatalogAlternative(latest),
      priceFollowUp: false,
      requiresFreshSearch,
    };
  }
  if (!priceFollowUp && !continuation && !options.isRefinement(latest))
    return null;

  const refinements = priceFollowUp
    ? []
    : continuation?.refinement
      ? [stripTerminalCatalogAlternative(continuation.refinement)]
      : continuation
        ? []
        : [stripTerminalCatalogAlternative(latest)];
  const matches = continuation?.matchesAnchor
    ? [continuation.matchesAnchor]
    : [];
  let requiresFreshSearch = continuation?.requiresFreshSearch ?? false;
  for (let index = messages.length - 2; index >= windowStart; index--) {
    const previous = messages[index].trim();
    if (!previous || options.isBoundary(previous)) return null;
    if (isCatalogAcknowledgement(previous)) continue;
    const priorContinuation = options.getContinuationRequest?.(previous);
    if (priorContinuation) {
      if (priorContinuation.matchesAnchor)
        matches.push(priorContinuation.matchesAnchor);
      if (priorContinuation.refinement)
        refinements.unshift(
          stripTerminalCatalogAlternative(priorContinuation.refinement)
        );
      if (priorContinuation.requiresFreshSearch) requiresFreshSearch = true;
      continue;
    }
    if (options.isPriceFollowUp(previous)) {
      continue;
    }
    if (options.isShopping(previous)) {
      if (matches.some((match) => !match(previous))) requiresFreshSearch = true;
      if (
        hasPendingFreshSearchBefore(index) &&
        !options.isCompleteSearch?.(previous)
      )
        requiresFreshSearch = true;
      return {
        text: [stripTerminalCatalogAlternative(previous), ...refinements].join(
          ' '
        ),
        priceFollowUp,
        requiresFreshSearch,
      };
    }
    if (!options.isRefinement(previous)) return null;
    refinements.unshift(stripTerminalCatalogAlternative(previous));
  }
  return null;
}
