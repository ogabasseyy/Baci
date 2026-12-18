import Constants from 'expo-constants';
import { getConfiguredQuizEdgeBaseUrl } from './get-configured-quiz-edge-base-url';

jest.mock('expo-constants', () => ({
  __esModule: true,
  default: {
    expoConfig: { extra: { quizEdgeUrl: 'https://fallback.example/prefix/' } },
  },
}));

const originalWorkerUrl = process.env.EXPO_PUBLIC_QUIZ_EDGE_URL;

beforeEach(() => {
  delete process.env.EXPO_PUBLIC_QUIZ_EDGE_URL;
});

afterEach(() => {
  if (originalWorkerUrl === undefined)
    delete process.env.EXPO_PUBLIC_QUIZ_EDGE_URL;
  else process.env.EXPO_PUBLIC_QUIZ_EDGE_URL = originalWorkerUrl;
  jest.restoreAllMocks();
});

it('uses the Expo bundle fallback and preserves its configured path', () => {
  expect(getConfiguredQuizEdgeBaseUrl('https://fallback.example/prefix')).toBe(
    'https://fallback.example/prefix'
  );
});

it('prefers the public bundle setting and pins the exact canonical Worker base', () => {
  process.env.EXPO_PUBLIC_QUIZ_EDGE_URL =
    '  https://WORKER.example:443/prefix/  ';
  expect(getConfiguredQuizEdgeBaseUrl('https://worker.example/prefix')).toBe(
    'https://worker.example/prefix'
  );
  expect(getConfiguredQuizEdgeBaseUrl('https://worker.example')).toBeNull();
  expect(
    getConfiguredQuizEdgeBaseUrl('https://worker.example:8443/prefix')
  ).toBeNull();
  expect(
    getConfiguredQuizEdgeBaseUrl('https://fallback.example/prefix')
  ).toBeNull();
});

it.each([
  'https://person:secret@worker.example/prefix',
  'https://worker.example/prefix?different=base',
  'https://worker.example/prefix#fragment',
  'https://worker.example/prefix?',
  'https://worker.example/prefix#',
  'http://worker.example/prefix',
])('fails closed on unsafe or ambiguous configuration (%s)', (url) => {
  process.env.EXPO_PUBLIC_QUIZ_EDGE_URL = url;
  expect(getConfiguredQuizEdgeBaseUrl()).toBeNull();
});

it('requires independent configuration for credential-bearing requests', () => {
  jest.replaceProperty(Constants, 'expoConfig', {
    name: 'Quiz',
    slug: 'quiz',
    extra: {},
  });
  expect(getConfiguredQuizEdgeBaseUrl('https://worker.example')).toBeNull();
});
