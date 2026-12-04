import { admitWithPlayerPass } from './admit-with-player-pass';
import { getQuizLimitedUseToken } from './quiz-app-attestation';
import { getQuizAuthHeaders } from './quiz-auth-headers';

jest.mock('expo/fetch', () => ({
  fetch: (...args: Parameters<typeof fetch>) => global.fetch(...args),
}));

jest.mock('./quiz-app-attestation', () => ({
  getQuizLimitedUseToken: jest.fn(),
}));
jest.mock('./quiz-auth-headers', () => ({
  getQuizAuthHeaders: jest.fn(),
}));

const pass = {
  pass: 'bqp1.pass.sig',
  expiresAtMs: 1000,
  edgeBaseUrl: 'https://edge.example/quiz-proxy/v2/',
};

const previousWorkerUrl = process.env.EXPO_PUBLIC_QUIZ_EDGE_URL;

beforeEach(() => {
  process.env.EXPO_PUBLIC_QUIZ_EDGE_URL =
    'https://EDGE.example:443/quiz-proxy/v2';
});

afterEach(() => {
  if (previousWorkerUrl === undefined)
    delete process.env.EXPO_PUBLIC_QUIZ_EDGE_URL;
  else process.env.EXPO_PUBLIC_QUIZ_EDGE_URL = previousWorkerUrl;
  jest.restoreAllMocks();
  jest.clearAllMocks();
});

it('stops before attestation when the authenticated user changes', async () => {
  jest.mocked(getQuizAuthHeaders).mockResolvedValue({
    headers: { Authorization: 'Bearer access' },
    userId: 'different-user',
  });
  await expect(
    admitWithPlayerPass(pass, 'event', '{}', 'expected-user', 'device')
  ).rejects.toMatchObject({ code: 'quiz_session_changed' });
  expect(getQuizLimitedUseToken).not.toHaveBeenCalled();
});

it('binds the limited-use token and scoped player pass to Worker check-in', async () => {
  jest.mocked(getQuizAuthHeaders).mockResolvedValue({
    headers: { Authorization: 'Bearer access' },
    userId: 'expected-user',
  });
  jest.mocked(getQuizLimitedUseToken).mockResolvedValue('attestation');
  const request = jest.spyOn(global, 'fetch').mockResolvedValue(
    new Response(JSON.stringify({ code: 'QUIZ_EVENT_CLOSED' }), {
      status: 409,
    })
  );

  await expect(
    admitWithPlayerPass(pass, 'event', '{}', 'expected-user', 'device')
  ).rejects.toMatchObject({ code: 'QUIZ_EVENT_CLOSED', status: 409 });
  expect(request).toHaveBeenCalledWith(
    'https://edge.example/quiz-proxy/v2/api/quiz/events/event/check-in',
    expect.objectContaining({
      method: 'POST',
      redirect: 'error',
      credentials: 'omit',
      headers: expect.objectContaining({
        Authorization: 'Bearer access',
        'X-Baci-Quiz-Contract': '2',
        'X-Baci-Quiz-Device-Fingerprint': 'device',
        'X-Baci-Quiz-Player-Pass': pass.pass,
        'X-Firebase-AppCheck': 'attestation',
      }),
    })
  );
});

it('rejects missing device identity before requesting attestation', async () => {
  jest.mocked(getQuizAuthHeaders).mockResolvedValue({
    headers: { Authorization: 'Bearer access' },
    userId: 'expected-user',
  });
  const request = jest
    .spyOn(global, 'fetch')
    .mockRejectedValue(new Error('Unexpected fetch'));
  await expect(
    admitWithPlayerPass(pass, 'event', '{}', 'expected-user', null)
  ).rejects.toMatchObject({ code: 'QUIZ_DEVICE_REQUIRED' });
  expect(getQuizLimitedUseToken).not.toHaveBeenCalled();
  expect(request).not.toHaveBeenCalled();
});

it.each([
  ['network errors', new TypeError('Network request failed')],
  ['gateway failures', new Response('null', { status: 503 })],
  [
    'missing Worker routes',
    new Response(JSON.stringify({ code: 'NOT_FOUND' }), { status: 404 }),
  ],
  ['invalid successful responses', new Response('{}', { status: 200 })],
])('classifies %s as Worker transport failures', async (_label, outcome) => {
  jest.mocked(getQuizAuthHeaders).mockResolvedValue({
    headers: { Authorization: 'Bearer access' },
    userId: 'expected-user',
  });
  jest.mocked(getQuizLimitedUseToken).mockResolvedValue('attestation');
  const request = jest.spyOn(global, 'fetch');
  if (outcome instanceof Error) request.mockRejectedValueOnce(outcome);
  else request.mockResolvedValueOnce(outcome);

  await expect(
    admitWithPlayerPass(pass, 'event', '{}', 'expected-user', 'device')
  ).rejects.toMatchObject({ code: 'QUIZ_EDGE_TRANSPORT_FAILED' });
  expect(request).toHaveBeenCalledTimes(1);
});

it('reports native attestation outages without disclosing errors or contacting the Worker', async () => {
  jest.mocked(getQuizAuthHeaders).mockResolvedValue({
    headers: { Authorization: 'Bearer access' },
    userId: 'expected-user',
  });
  jest
    .mocked(getQuizLimitedUseToken)
    .mockRejectedValueOnce(new Error('private native details'));
  const request = jest
    .spyOn(global, 'fetch')
    .mockRejectedValue(new Error('Unexpected fetch'));
  await expect(
    admitWithPlayerPass(pass, 'event', '{}', 'expected-user', 'device')
  ).rejects.toMatchObject({
    code: 'QUIZ_ATTESTATION_UNAVAILABLE',
    message: 'Device attestation is temporarily unavailable.',
    status: 503,
  });
  expect(request).not.toHaveBeenCalled();
});

it.each([
  'https://untrusted.example/quiz-proxy/v2',
  'https://edge.example/untrusted-path',
  'https://edge.example/quiz-proxy/v2?forward=https://untrusted.example',
])('rejects an unpinned Worker URL before auth, attestation, or fetch (%s)', async (edgeBaseUrl) => {
  jest.mocked(getQuizAuthHeaders).mockResolvedValue({
    headers: { Authorization: 'Bearer access' },
    userId: 'expected-user',
  });
  jest.mocked(getQuizLimitedUseToken).mockResolvedValue('attestation');
  const request = jest
    .spyOn(global, 'fetch')
    .mockRejectedValue(new Error('Unexpected fetch'));
  await expect(
    admitWithPlayerPass(
      { ...pass, edgeBaseUrl },
      'event',
      '{}',
      'expected-user',
      'device'
    )
  ).rejects.toMatchObject({ code: 'QUIZ_EDGE_URL_MISMATCH' });
  expect(getQuizAuthHeaders).not.toHaveBeenCalled();
  expect(getQuizLimitedUseToken).not.toHaveBeenCalled();
  expect(request).not.toHaveBeenCalled();
});
