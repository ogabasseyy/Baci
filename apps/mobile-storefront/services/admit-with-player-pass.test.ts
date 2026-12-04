import { admitWithPlayerPass } from './admit-with-player-pass';
import { getQuizLimitedUseToken } from './quiz-app-attestation';
import { getQuizAuthHeaders } from './quiz-auth-headers';

jest.mock('./quiz-app-attestation', () => ({
  getQuizLimitedUseToken: jest.fn(),
}));
jest.mock('./quiz-auth-headers', () => ({
  getQuizAuthHeaders: jest.fn(),
}));

const pass = {
  pass: 'bqp1.pass.sig',
  expiresAtMs: 1000,
  edgeBaseUrl: 'https://edge.example/',
};

afterEach(() => {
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
    'https://edge.example/api/quiz/events/event/check-in',
    expect.objectContaining({
      method: 'POST',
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
