export function JumiaCachedHistorySummary({
  updatedAt,
  destinationLabel,
  connectionNotice,
  original,
  cancelled,
  counts,
}: {
  updatedAt: string;
  destinationLabel: string;
  connectionNotice: string | null;
  original: number;
  cancelled: number;
  counts: {
    attempted: number;
    receipted: number;
    unresolved: number;
    disputed: number;
  } | null;
}) {
  const metrics = [
    ['Original items', original],
    ['Cancelled items', cancelled],
    ...(counts
      ? [
          ['Attempted items', counts.attempted],
          ['Items with a recorded, undisputed feed receipt', counts.receipted],
          ['Unresolved attempted items', counts.unresolved],
          ['Items with disputed evidence', counts.disputed],
        ]
      : []),
  ];

  return (
    <div className="grid gap-1 text-sm">
      <p className="font-medium break-all">{destinationLabel}</p>
      {connectionNotice && (
        <p className="text-muted-foreground">{connectionNotice}</p>
      )}
      <dl className="flex flex-wrap gap-4">
        {metrics.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-muted-foreground">
        Batch record last updated <time dateTime={updatedAt}>{updatedAt}</time>.
      </p>
      {counts && counts.disputed > 0 && (
        <p className="text-muted-foreground">
          Saved feed and item states may be superseded by disputed evidence.
          Disputed submissions remain unresolved.
        </p>
      )}
    </div>
  );
}
