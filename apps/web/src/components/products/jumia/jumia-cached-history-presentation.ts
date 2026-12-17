type SavedObservation<State extends string> = {
  state: State;
  checkedAt: string;
};

type SubmissionDisplayInput =
  | { kind: 'not-started' }
  | { kind: 'recorded'; feedId: string }
  | { kind: 'created' }
  | { kind: 'rejected' }
  | { kind: 'unknown' }
  | { kind: 'cancelled-before-send' };

type CachedHistoryDisplayInput = {
  destinationLabel: string;
  connected: boolean | null;
  counts: {
    original: number;
    cancelled: number;
    submitted: number | null;
    unresolved: number | null;
  };
  preflight: { checked: number; total: number } | null;
  rows: readonly {
    sellerSku: string | null;
    submission: SubmissionDisplayInput;
    feed?: SavedObservation<'processing' | 'complete' | 'failed'>;
    qc?: SavedObservation<'pending' | 'approved' | 'rejected'>;
    product?: SavedObservation<'found' | 'not-found'>;
    visibility?: SavedObservation<'visible' | 'not-visible'>;
  }[];
};

function presentSubmission(submission: SubmissionDisplayInput) {
  switch (submission.kind) {
    case 'not-started':
      return { label: 'Submission not started' };
    case 'recorded':
      return { label: 'Feed receipt recorded', feedId: submission.feedId };
    case 'created':
      return { label: 'Saved creation confirmed' };
    case 'rejected':
      return { label: 'Saved creation rejected' };
    case 'unknown':
      return { label: 'Submission unknown' };
    case 'cancelled-before-send':
      return { label: 'Cancelled before submission' };
  }
}

function presentSavedObservation<State extends string>(
  observation: SavedObservation<State> | undefined,
  labels: Record<State, string>,
  missingLabel: string
) {
  if (!observation) {
    return { label: missingLabel };
  }

  return {
    label: labels[observation.state],
    evidence: 'Saved, unverified',
    checkedAt: observation.checkedAt,
  };
}

/**
 * Formats saved display inputs, not an API response. The caller must supply
 * observations already scoped to the row's SKU and exact batch destination.
 * Cached observations never confer permission or settle a submission.
 */
export function presentJumiaCachedHistory(input: CachedHistoryDisplayInput) {
  let connectionNotice = null;
  if (input.connected === null) {
    connectionNotice =
      'Jumia connection status unknown. Showing saved history.';
  } else if (!input.connected) {
    connectionNotice =
      'Jumia is disconnected. Showing saved history for this destination.';
  }
  return {
    destinationLabel: input.destinationLabel,
    connectionNotice,
    counts: input.counts,
    preflight: input.preflight,
    rows: input.rows.map((row) => ({
      sellerSku: row.sellerSku,
      submission: presentSubmission(row.submission),
      feed: presentSavedObservation(
        row.feed,
        {
          processing: 'Feed processing',
          complete: 'Feed complete',
          failed: 'Feed failed',
        },
        'Feed status unknown'
      ),
      qc: presentSavedObservation(
        row.qc,
        {
          pending: 'QC pending',
          approved: 'QC approved',
          rejected: 'QC rejected',
        },
        'QC status unknown'
      ),
      product: presentSavedObservation(
        row.product,
        { found: 'Product found', 'not-found': 'Product not found' },
        'Product unknown'
      ),
      visibility: presentSavedObservation(
        row.visibility,
        { visible: 'Reported visible', 'not-visible': 'Reported not visible' },
        'Visibility unknown'
      ),
    })),
  };
}
