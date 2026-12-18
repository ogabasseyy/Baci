interface CompareTableGroup {
  category: string;
  rows: Array<{
    label: string;
    leftValue: string;
    rightValue: string;
  }>;
}

interface CompareComparisonTableProps {
  groups: CompareTableGroup[];
  leftColumnLabel: string;
  rightColumnLabel: string;
}

/**
 * Renders the grouped specification comparison matrix table for product and
 * brand comparison pages.
 */
export function CompareComparisonTable({
  groups,
  leftColumnLabel,
  rightColumnLabel,
}: CompareComparisonTableProps) {
  return (
    <section className="compare-matrix mt-10 overflow-x-auto rounded-2xl border border-store-border bg-store-background shadow-sm">
      <table
        aria-label="Product comparison table"
        className="min-w-full border-collapse text-left"
      >
        <thead className="bg-store-background-text/10">
          <tr>
            <th
              scope="col"
              className="px-4 py-3 text-sm font-semibold text-store-background-text"
            >
              Spec
            </th>
            <th
              scope="col"
              className="px-4 py-3 text-sm font-semibold text-store-background-text"
            >
              {leftColumnLabel}
            </th>
            <th
              scope="col"
              className="px-4 py-3 text-sm font-semibold text-store-background-text"
            >
              {rightColumnLabel}
            </th>
          </tr>
        </thead>
        {groups.map((group) => (
          <tbody key={group.category}>
            <tr className="border-t border-store-background-text/10 align-top">
              <th
                scope="rowgroup"
                colSpan={3}
                className="bg-store-background-text/5 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-store-background-text/70"
              >
                {group.category}
              </th>
            </tr>
            {group.rows.map((row) => (
              <tr
                key={`${group.category}-${row.label}`}
                className="border-t border-store-background-text/10 align-top"
              >
                <th
                  scope="row"
                  className="px-4 py-3 text-sm font-medium text-store-background-text"
                >
                  {row.label}
                </th>
                <td className="px-4 py-3 text-sm text-store-background-text/70">
                  {row.leftValue}
                </td>
                <td className="px-4 py-3 text-sm text-store-background-text/70">
                  {row.rightValue}
                </td>
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </section>
  );
}
