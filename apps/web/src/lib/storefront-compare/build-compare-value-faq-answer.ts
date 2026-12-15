export function buildCompareValueFaqAnswer({
  leftName,
  rightName,
  differenceLabels,
}: {
  leftName: string;
  rightName: string;
  differenceLabels: string;
}): string {
  const primaryFactor =
    differenceLabels.split(' and ')[0] || 'key specifications';
  return `${leftName} is the better fit if its advantages in ${primaryFactor} matter more than the savings on ${rightName}; otherwise compare current variant prices and specifications before ordering.`;
}
