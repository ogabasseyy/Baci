import { describe, expect, it, vi } from 'vitest';
import {
  beginPiggyvestPetrockSubmissionWithReplay,
  PETROCK_WALLET_BEGIN_ATTEMPTS,
} from './replay-petrock-wallet-begin';

vi.mock('server-only', () => ({}));

const start = {
  claimToken: '22222222-2222-4222-8222-222222222222',
  costUsd: 1.5,
  feedbackTokenHash: 'hash',
  identifierCiphertext: 'cipher',
  lookupId: '11111111-1111-4111-8111-111111111111',
  providerAttemptStartedAt: '2026-11-29T12:00:00.000Z',
  referenceId: 'ref-1',
  supabaseAdmin: {} as never,
};

const lost = () => new TypeError('fetch failed');

describe('beginPiggyvestPetrockSubmissionWithReplay', () => {
  it('records once when the first answer arrives', async () => {
    const begin = vi.fn().mockResolvedValue(undefined);
    await beginPiggyvestPetrockSubmissionWithReplay(start, begin);
    expect(begin).toHaveBeenCalledTimes(1);
  });

  it('confirms a begin whose answer was lost by replaying the same submission', async () => {
    const begin = vi
      .fn()
      .mockRejectedValueOnce(lost())
      .mockResolvedValueOnce(undefined);
    await expect(
      beginPiggyvestPetrockSubmissionWithReplay(start, begin)
    ).resolves.toBeUndefined();
    expect(begin).toHaveBeenCalledTimes(2);
    // The replay carries the same reference, which the database answers as done.
    expect(begin.mock.calls[1][0]).toBe(start);
    expect(begin.mock.calls[1][0].referenceId).toBe('ref-1');
  });

  it('replays a lost answer through the real begin: the committed replay answers true', async () => {
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({ data: null, error: { code: 'PGRST000' } })
      .mockResolvedValueOnce({ data: true, error: null });
    await beginPiggyvestPetrockSubmissionWithReplay({
      ...start,
      supabaseAdmin: { rpc } as never,
    });
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc.mock.calls[0]).toEqual(rpc.mock.calls[1]);
    expect(rpc.mock.calls[1][0]).toBe(
      'begin_piggyvest_petrock_imei_submission'
    );
  });

  it('replays the lost answer supabase-js resolves (no thrown TypeError) (CodeRabbit)', async () => {
    const lostAnswer = {
      code: '',
      details: '',
      hint: '',
      message: 'TypeError: fetch failed',
    };
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({ data: null, error: lostAnswer, status: 0 })
      .mockResolvedValueOnce({ data: true, error: null });
    await beginPiggyvestPetrockSubmissionWithReplay({
      ...start,
      supabaseAdmin: { rpc } as never,
    });
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc.mock.calls[1][1]).toMatchObject({
      p_claim_token: start.claimToken,
      p_reference_id: 'ref-1',
    });
  });

  it('never replays a definite refusal', async () => {
    const refused = {
      code: '42501',
      message: 'imei_access_lookup_not_pending',
    };
    const begin = vi.fn().mockRejectedValue(refused);
    await expect(
      beginPiggyvestPetrockSubmissionWithReplay(start, begin)
    ).rejects.toBe(refused);
    expect(begin).toHaveBeenCalledTimes(1);
  });

  it('gives up after the attempt limit when every answer is lost', async () => {
    const begin = vi.fn().mockRejectedValue(lost());
    await expect(
      beginPiggyvestPetrockSubmissionWithReplay(start, begin)
    ).rejects.toBeInstanceOf(TypeError);
    expect(begin).toHaveBeenCalledTimes(PETROCK_WALLET_BEGIN_ATTEMPTS);
  });
});
