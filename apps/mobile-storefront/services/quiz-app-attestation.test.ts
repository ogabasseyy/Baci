import { requestQuizV2 } from '@/services/quiz-request';
import {
  getQuizAttestationHeaders,
  QUIZ_APP_CHECK_HEADER,
  QUIZ_ATTESTATION_NONCE_HEADER,
} from './quiz-app-attestation';

jest.mock('@/services/quiz-request', () => ({ requestQuizV2: jest.fn() }));

const mockRequest = requestQuizV2 as jest.Mock;

describe('getQuizAttestationHeaders', () => {
  beforeEach(() => mockRequest.mockReset());

  it('fetches a challenge then a fresh token and returns both headers', async () => {
    mockRequest.mockResolvedValue({ expiresAt: 'x', nonce: 'n'.repeat(43) });
    const provider = jest.fn().mockResolvedValue('tok');
    const headers = await getQuizAttestationHeaders('e1', {}, provider);
    expect(headers).toEqual({
      [QUIZ_APP_CHECK_HEADER]: 'tok',
      [QUIZ_ATTESTATION_NONCE_HEADER]: 'n'.repeat(43),
    });
    expect(mockRequest.mock.invocationCallOrder[0]).toBeLessThan(
      provider.mock.invocationCallOrder[0]
    );
  });
  it('returns null when the device cannot mint a token', async () => {
    mockRequest.mockResolvedValue({ expiresAt: 'x', nonce: 'n'.repeat(43) });
    expect(
      await getQuizAttestationHeaders('e1', {}, async () => null)
    ).toBeNull();
  });
  it('returns null instead of throwing when the challenge fails', async () => {
    mockRequest.mockRejectedValue(new Error('offline'));
    const provider = jest.fn();
    expect(await getQuizAttestationHeaders('e1', {}, provider)).toBeNull();
    expect(provider).not.toHaveBeenCalled();
  });
  it('does not request a challenge when no provider is registered', async () => {
    expect(await getQuizAttestationHeaders('e1', {})).toBeNull();
    expect(mockRequest).not.toHaveBeenCalled();
  });
});

it('uses the linked native limited-use provider when the release flag is enabled', async () => {
  const old = process.env.EXPO_PUBLIC_QUIZ_EDGE_ADMISSION_ENABLED;
  process.env.EXPO_PUBLIC_QUIZ_EDGE_ADMISSION_ENABLED = 'true';
  const mint = jest.fn(async () => 'limited-use-token');
  jest.doMock('expo', () => ({
    requireOptionalNativeModule: (name: string) =>
      name === 'BaciQuizAppCheck' ? { getLimitedUseToken: mint } : null,
  }));
  try {
    let getToken: (() => Promise<string | null>) | undefined;
    jest.isolateModules(() => {
      getToken = (
        jest.requireActual(
          './quiz-app-attestation'
        ) as typeof import('./quiz-app-attestation')
      ).getQuizLimitedUseToken;
    });
    expect(await getToken?.()).toBe('limited-use-token');
    expect(mint).toHaveBeenCalledTimes(1);
  } finally {
    jest.dontMock('expo');
    if (old === undefined)
      delete process.env.EXPO_PUBLIC_QUIZ_EDGE_ADMISSION_ENABLED;
    else process.env.EXPO_PUBLIC_QUIZ_EDGE_ADMISSION_ENABLED = old;
  }
});
