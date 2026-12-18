/**
 * Compute a complete one-to-one assignment between `leftItems` and `rightItems`
 * using Kuhn's bipartite augmenting-path matching so tolerance-based matches
 * remain independent of array ordering.
 *
 * Returns `result[leftIndex] = rightIndex` when every item can be matched, or
 * `null` otherwise.
 */
export function matchQuoteItemsOneToOne<TLeft, TRight>(
  leftItems: readonly TLeft[],
  rightItems: readonly TRight[],
  matches: (left: TLeft, right: TRight) => boolean
): number[] | null {
  if (leftItems.length !== rightItems.length) return null;
  if (leftItems.length === 0) return [];

  const matchedLeftForRight = new Array<number>(rightItems.length).fill(-1);

  const tryAssign = (leftIndex: number, visitedRight: Set<number>): boolean => {
    const leftItem = leftItems[leftIndex];
    for (let rightIndex = 0; rightIndex < rightItems.length; rightIndex++) {
      if (
        visitedRight.has(rightIndex) ||
        !matches(leftItem, rightItems[rightIndex])
      ) {
        continue;
      }
      visitedRight.add(rightIndex);
      const incumbentLeft = matchedLeftForRight[rightIndex];
      if (incumbentLeft === -1 || tryAssign(incumbentLeft, visitedRight)) {
        matchedLeftForRight[rightIndex] = leftIndex;
        return true;
      }
    }
    return false;
  };

  for (let leftIndex = 0; leftIndex < leftItems.length; leftIndex++) {
    if (!tryAssign(leftIndex, new Set<number>())) {
      return null;
    }
  }

  const assignment = new Array<number>(leftItems.length).fill(-1);
  for (
    let rightIndex = 0;
    rightIndex < matchedLeftForRight.length;
    rightIndex++
  ) {
    const leftIndex = matchedLeftForRight[rightIndex];
    if (leftIndex !== -1) {
      assignment[leftIndex] = rightIndex;
    }
  }
  return assignment;
}
