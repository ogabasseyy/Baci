import { isRenderableVariantAxis } from './non-renderable-variant-axes';
export function getRenderableAxesFromOptions(
  options: Record<string, string[]>
) {
  const priorityOrder = [
    'condition',
    'storage',
    'ram',
    'sim_type',
    'connectivity',
    'size',
    'platform',
  ];

  return Object.entries(options)
    .filter(([axis, options]) => isRenderableVariantAxis(axis, options.length))
    .sort(([leftAxis], [rightAxis]) => {
      const leftPriority = priorityOrder.indexOf(leftAxis);
      const rightPriority = priorityOrder.indexOf(rightAxis);
      const priorityDifference =
        (leftPriority === -1 ? priorityOrder.length : leftPriority) -
        (rightPriority === -1 ? priorityOrder.length : rightPriority);
      return priorityDifference || leftAxis.localeCompare(rightAxis);
    })
    .map(([axis]) => axis);
}
