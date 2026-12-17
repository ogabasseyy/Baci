import { expect, it } from 'vitest';
import {
  getPublicationCredentials,
  verifyQuizPublicationAuth,
} from './publication-auth';

it('accepts the publication key only as the configured bearer and retains coordinator access', () => {
  const key = 'a'.repeat(64);
  const credentials = getPublicationCredentials({
    QUIZ_EDGE_PUBLICATION_SECRET: key,
    QUIZ_INTERNAL_COORDINATOR_SECRET: 'coordinator',
  });
  expect(() =>
    verifyQuizPublicationAuth(`Bearer ${key}`, credentials)
  ).not.toThrow();
  expect(() =>
    verifyQuizPublicationAuth('Bearer coordinator', credentials)
  ).not.toThrow();
  expect(() => verifyQuizPublicationAuth(key, credentials)).toThrow();
  expect(() => verifyQuizPublicationAuth(null, credentials)).toThrow();
  expect(() =>
    verifyQuizPublicationAuth(`Bearer ${key}`, {
      ...credentials,
      publicationSecret: undefined,
    })
  ).toThrow();
});
