import { expect, it, vi } from 'vitest';
import { makeFixture } from './jumia-create-product-transport.test-fixtures';
import { sendJumiaSingleHttpsAttempt } from './jumia-single-https-attempt';

vi.mock('./jumia-single-https-attempt', () => ({
  sendJumiaSingleHttpsAttempt: vi.fn(),
}));

it('refuses a bearer larger than the provider envelope before asking for a commit', async () => {
  const { start, commit, getCredential } = makeFixture();
  getCredential.mockResolvedValueOnce({
    ...(await getCredential()),
    accessToken: 'a'.repeat(8193),
  });
  expect(await start()).toEqual({ kind: 'not-dispatched' });
  expect(commit).not.toHaveBeenCalled();
  expect(sendJumiaSingleHttpsAttempt).not.toHaveBeenCalled();
});

it('accepts the exact provider bearer length at the one-shot wire boundary', async () => {
  const { start, getCredential, send } = makeFixture();
  const accessToken = 'a'.repeat(8192);
  getCredential.mockResolvedValueOnce({
    ...(await getCredential()),
    accessToken,
  });
  vi.mocked(sendJumiaSingleHttpsAttempt).mockImplementationOnce(send);
  expect((await start()).kind).toBe('receipt');
  const [, options] =
    vi.mocked(sendJumiaSingleHttpsAttempt).mock.calls.at(-1) ?? [];
  expect(new Headers(options?.headers).get('authorization')).toBe(
    `Bearer ${accessToken}`
  );
});
