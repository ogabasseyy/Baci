import { describe, expect, it } from 'vitest';
import { getQuizVpsPublicationSecret } from './quiz-vps-publication-config';

const origin = 'https://baci-quiz-room-prototype.ogabassey-ai.workers.dev';
const key = 'ad09'.repeat(16);
const env = {
  QUIZ_EDGE_WORKER_URL: origin,
  QUIZ_EDGE_PUBLICATION_SECRET: key,
};

describe('VPS quiz publication credentials', () => {
  it.each([
    origin,
    `${origin}/`,
    `  ${origin}/\n`,
  ])('accepts the pinned Worker URL %s with a dedicated key', (url) => {
    expect(
      getQuizVpsPublicationSecret({
        QUIZ_EDGE_WORKER_URL: url,
        QUIZ_EDGE_PUBLICATION_SECRET: ` ${key}\n`,
        QUIZ_INTERNAL_COORDINATOR_SECRET: 'b'.repeat(64),
        CRON_SECRET: 'c'.repeat(64),
        INTERNAL_API_SECRET: 'd'.repeat(64),
      })
    ).toBe(key);
  });

  it.each([
    undefined,
    '',
    'https://usebaci.com',
    origin.replace('https:', 'http:'),
    `${origin}.example.org`,
    `${origin}@example.org`,
    `${origin}/api/quiz`,
    `${origin}?redirect=1`,
    `${origin}#other`,
  ])('withholds the key for unapproved destination %s', (url) => {
    expect(
      getQuizVpsPublicationSecret({ ...env, QUIZ_EDGE_WORKER_URL: url })
    ).toBeUndefined();
  });

  it.each([
    undefined,
    '',
    '   ',
    key.slice(1),
    `${key}1`,
    key.toUpperCase(),
    'g'.repeat(64),
  ])('rejects missing or malformed publication key case %#', (value) => {
    expect(
      getQuizVpsPublicationSecret({
        ...env,
        QUIZ_EDGE_PUBLICATION_SECRET: value,
      })
    ).toBeUndefined();
  });

  it.each([
    'QUIZ_INTERNAL_COORDINATOR_SECRET',
    'CRON_SECRET',
    'INTERNAL_API_SECRET',
  ])('rejects reuse of %s even with surrounding whitespace', (name) => {
    expect(
      getQuizVpsPublicationSecret({ ...env, [name]: ` ${key}\n` })
    ).toBeUndefined();
  });
});
