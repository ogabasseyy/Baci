import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { rewriteMobileHeadline } from './rewrite-mobile-headline';

const run = vi.hoisted(() => vi.fn());
vi.mock('@/lib/builder-ai/copilot-providers', () => ({
  copilotProviders: () => ({ providers: [{}] }),
}));
vi.mock('@/lib/builder-ai/run-builder-ai-provider-chain', () => ({
  runBuilderAiProviderChain: run,
}));
const rewrite = () =>
  rewriteMobileHeadline('Old', 'Shorter', new AbortController().signal);
const op = {
  kind: 'update_component',
  componentId: 'hero',
  patch: { componentType: 'Hero', title: 'New' },
};
beforeEach(() => {
  run.mockReset();
  vi.stubEnv('BACI_COPILOT_MONTHLY_CENTS', '1000');
});
afterEach(() => {
  vi.unstubAllEnvs();
});
it.each([
  undefined,
  '',
  '0',
  '-1',
  '1.5',
  '1001',
])('fails closed for a missing or invalid cap %s', async (cap) => {
  vi.stubEnv('BACI_COPILOT_MONTHLY_CENTS', cap);
  await expect(rewrite()).rejects.toThrow('accounting unavailable');
  expect(run).not.toHaveBeenCalled();
});
it('returns only a changed hero title within the limit', async () => {
  run.mockResolvedValue({ status: 'proposed', operations: [op] });
  expect(await rewrite()).toMatchObject({
    content: [{ props: { id: 'hero', title: 'New' } }],
  });
});
it('rejects refusals, unrelated changes, unchanged and unsafe copy', async () => {
  for (const operations of [
    [],
    [op, op],
    [{ ...op, componentId: 'other' }],
    [{ ...op, kind: 'delete_component' }],
    [{ ...op, patch: { componentType: 'Text', title: 'New' } }],
    ...['Old', '<script>', '', 'a'.repeat(181)].map((title) => [
      { ...op, patch: { ...op.patch, title } },
    ]),
  ]) {
    run.mockResolvedValueOnce({ status: 'proposed', operations });
    expect(await rewrite()).toBeUndefined();
  }
  run.mockResolvedValueOnce({ status: 'refused' });
  expect(await rewrite()).toBeUndefined();
});
it('propagates provider failure to the route without another request', async () => {
  run.mockRejectedValueOnce(Error('offline'));
  await expect(rewrite()).rejects.toThrow('offline');
  expect(run).toHaveBeenCalledOnce();
});
