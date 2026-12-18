import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { BatchHandoffReceiptView } from './batch-handoff-receipt';

const batchId = 'c4485970-8a52-4687-95d9-84984b37129f';

it.each([
  [false, 'preflight', 'Staged new batch'],
  [true, 'cancelled', 'Existing batch'],
  [true, 'submission_unknown', 'Existing batch'],
] as const)('shows the actual %s replay outcome and current %s status', (replayed, status, label) => {
  render(
    <BatchHandoffReceiptView
      receipt={{ batchId, status, replayed, totalItems: 2 }}
    />
  );

  const result = screen.getByRole('status');
  expect(result).toHaveTextContent(
    `${label} ${batchId}. Current status: ${status}.`
  );
  expect(result).toHaveTextContent('This action did not send a feed to Jumia.');
});
