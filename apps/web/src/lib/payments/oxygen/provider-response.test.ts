import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { oxygenDiagnostic } from './provider-diagnostic';
import {
  readBoundedOxygenJsonBody,
  recognizeOxygenHttpRejectionCode,
} from './provider-response';

describe('Oxygen provider response helpers', () => {
  it('recognizes definite 400 provider rejections and ignores 500 or wrong-op responses', () => {
    const base = oxygenDiagnostic('book', 'http', 'rejected', 0);
    base.httpStatus = 400;
    base.providerMessage = 'User has an active loan';
    expect(recognizeOxygenHttpRejectionCode('book', base)).toBe(
      'OXYGEN_ACTIVE_LOAN'
    );
    expect(
      recognizeOxygenHttpRejectionCode('eligibility', base)
    ).toBeUndefined();

    const indeterminate = oxygenDiagnostic('book', 'http', 'indeterminate', 0);
    indeterminate.httpStatus = 500;
    indeterminate.providerMessage = 'User has an active loan';
    expect(
      recognizeOxygenHttpRejectionCode('book', indeterminate)
    ).toBeUndefined();
  });

  it('reads bounded JSON bodies and rejects non-JSON payloads', async () => {
    const observe = vi.fn();
    await expect(
      readBoundedOxygenJsonBody(Response.json({ ok: true }), observe)
    ).resolves.toEqual({ ok: true });
    expect(observe).toHaveBeenCalledWith(
      'parsed',
      { ok: true },
      undefined,
      expect.any(Buffer)
    );

    const observeInvalid = vi.fn();
    await expect(
      readBoundedOxygenJsonBody(new Response('not-json'), observeInvalid)
    ).rejects.toThrow('Invalid response');
    expect(observeInvalid).toHaveBeenCalledWith(
      'non_json',
      undefined,
      undefined,
      expect.any(Buffer)
    );
  });
});
