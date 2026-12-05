import { formatPhoneStorage } from './format-phone-storage';

type Option = {
  productName?: string;
  facts?: { min?: number; storage: number[]; name: string } | null;
};

export function describePhoneComparison(input: {
  first?: Option;
  second?: Option;
  comparingStorage: boolean;
  comparePrice: boolean;
  compareSameModel: boolean;
  qualitativeComparison: boolean;
  hasBudget: boolean;
  featureChoice?: 0 | 1 | null;
  money: Intl.NumberFormat;
}) {
  const {
    first,
    second,
    comparingStorage,
    comparePrice,
    compareSameModel,
    qualitativeComparison,
    hasBudget,
    featureChoice,
    money,
  } = input;
  if (!first || !second) return [];
  const lines: string[] = [];
  const firstAvailable = first.facts?.min !== undefined;
  const secondAvailable = second.facts?.min !== undefined;
  if (comparingStorage && second) {
    const firstMax = first.facts?.storage.at(-1);
    const secondMax = second.facts?.storage.at(-1);
    if (firstMax && secondMax) {
      if (firstMax === secondMax) {
        lines.push(
          `Both have an available ${formatPhoneStorage(firstMax)} storage option.`
        );
      } else {
        const greater = firstMax > secondMax ? first : second;
        lines.push(
          `${greater.productName} has the larger available storage option of ${formatPhoneStorage(Math.max(firstMax, secondMax))}.`
        );
      }
    }
  } else if (
    comparePrice &&
    first.facts?.min !== undefined &&
    second?.facts?.min !== undefined
  ) {
    const difference = first.facts.min - second.facts.min;
    if (difference) {
      const cheaper = difference < 0 ? first : second;
      const cheaperName = compareSameModel
        ? cheaper.facts?.name
        : cheaper.productName;
      lines.push(
        `For a lower upfront cost, ${cheaperName} has the lower starting price by ${money.format(Math.abs(difference))}. Check that storage and condition suit you before choosing.`
      );
    } else {
      lines.push(
        'Both start at the same price. Compare the available storage and condition before choosing.'
      );
    }
  } else if (second && firstAvailable !== secondAvailable) {
    const available = firstAvailable ? first : second;
    lines.push(
      qualitativeComparison && hasBudget
        ? `I can confirm ${available.productName} fits your budget.${featureChoice == null ? ' I couldn’t verify which phone is better for that feature.' : ''}`
        : `If you’re buying now, ${available.productName} is the option I could confirm for your request.`
    );
  }
  if (featureChoice != null) {
    const favored = featureChoice === 0 ? first : second;
    lines.push(
      favored.facts?.min === undefined
        ? `For your priority, the manufacturer specs favor ${favored.productName}, which I couldn’t confirm for your purchase requirements.`
        : `For your priority, I’d choose ${favored.productName} based on the manufacturer specs below.`
    );
  }
  return lines;
}
