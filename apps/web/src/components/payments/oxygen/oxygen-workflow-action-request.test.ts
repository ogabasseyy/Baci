import { expect, it, vi } from 'vitest';

const { fetchWithCsrf } = vi.hoisted(() => ({ fetchWithCsrf: vi.fn() }));
vi.mock('@/lib/api-client', () => ({ fetchWithCsrf }));

import { sendOxygenWorkflowAction } from './oxygen-workflow-action-request';

it('advertises support for safe eligibility reasons, progress, and selfieBlock with a 65s timeout', () => {
  const timeoutSignal = AbortSignal.timeout(65_000);
  const timeoutSpy = vi
    .spyOn(AbortSignal, 'timeout')
    .mockReturnValue(timeoutSignal);
  try {
    sendOxygenWorkflowAction('{}');
    expect(timeoutSpy).toHaveBeenCalledWith(65_000);
    expect(fetchWithCsrf).toHaveBeenCalledWith(
      '/api/payments/oxygen/workflows/actions',
      {
        method: 'POST',
        body: '{}',
        cache: 'no-store',
        signal: timeoutSignal,
        headers: {
          'x-oxygen-eligibility-reason': '1',
          'x-oxygen-eligibility-explanation': '1',
          'x-oxygen-eligibility-progress': '1',
          'x-oxygen-phone-handoff': '1',
          'x-oxygen-selfie-block': '1',
        },
      }
    );
  } finally {
    timeoutSpy.mockRestore();
  }
});
it('allows cold authentication on both eligibility attempts and time to save', () => {
  const timeout = vi.spyOn(AbortSignal, 'timeout');
  try {
    sendOxygenWorkflowAction('{}', 'refresh_eligibility');
    expect(timeout).toHaveBeenLastCalledWith(2 * (30_000 + 40_000) + 20_000);
    sendOxygenWorkflowAction('{}', 'book');
    expect(timeout).toHaveBeenLastCalledWith(65_000);
  } finally {
    timeout.mockRestore();
  }
});
