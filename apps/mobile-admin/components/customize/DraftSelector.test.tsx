import './editor-test-setup';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { DraftSelector } from './DraftSelector';
import { mocks } from './editor-test-setup';

it('shows loading, retries inspection and opens the template only after success', async () => {
  const client = new QueryClient();
  mocks.api
    .mockRejectedValueOnce(Error('Offline'))
    .mockResolvedValueOnce({ draft: null });
  render(
    <QueryClientProvider client={client}>
      <DraftSelector merchantId="qa">Template</DraftSelector>
    </QueryClientProvider>
  );
  expect(screen.getByText('loading')).toBeTruthy();
  fireEvent.click(await screen.findByText('Try again'));
  expect(await screen.findByText('Template')).toBeTruthy();
  client.clear();
});
it('retains the mounted template on background inspection errors', async () => {
  const client = new QueryClient();
  mocks.api
    .mockResolvedValueOnce({ draft: null })
    .mockRejectedValueOnce(Error('offline'));
  render(
    <QueryClientProvider client={client}>
      <DraftSelector merchantId="qa">Template</DraftSelector>
    </QueryClientProvider>
  );
  const template = await screen.findByText('Template');
  await client.refetchQueries();
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(screen.getByText('Template')).toBe(template);
  client.clear();
});
