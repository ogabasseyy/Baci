import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { JumiaCachedHistorySummary } from './jumia-cached-history-summary';

it('uses protected counts without presenting a disputed receipt as confirmation', () => {
  render(
    <JumiaCachedHistorySummary
      updatedAt="2026-12-17T01:00:00Z"
      destinationLabel="NG · test"
      connectionNotice="Saved only"
      original={10}
      cancelled={1}
      counts={{ attempted: 3, receipted: 0, unresolved: 3, disputed: 3 }}
    />
  );

  expect(
    screen.getByText('Items with disputed evidence').nextElementSibling
  ).toHaveTextContent('3');
  expect(
    screen.getByText(/disputed submissions remain unresolved/i)
  ).toBeVisible();
});
