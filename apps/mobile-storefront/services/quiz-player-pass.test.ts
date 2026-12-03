import * as SecureStore from 'expo-secure-store';
import { passStorageKey, readPlayerPass } from './quiz-player-pass';

jest.mock('expo-secure-store', () => ({ getItemAsync: jest.fn() }));
jest.mock('./quiz-app-attestation', () => ({}));
jest.mock('./quiz-auth-headers', () => ({}));

const fingerprint = 'a'.repeat(64);
const pass = {
  pass: 'bqp1.payload.signature',
  edgeBaseUrl: 'https://quiz.example',
  expiresAtMs: 2001,
};
const scope = { origin: 'https://origin.example', rulesVersion: 'rules-1' };

afterEach(() => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
});

it('isolates stored passes by event, user, and device and rejects incomplete keys', () => {
  const key = passStorageKey('event-1', 'user-1', fingerprint);
  expect(key).toBeTruthy();
  expect(passStorageKey('event-2', 'user-1', fingerprint)).not.toBe(key);
  expect(passStorageKey('event-1', 'user-2', fingerprint)).not.toBe(key);
  expect(passStorageKey('event-1', 'user-1', 'b'.repeat(64))).not.toBe(key);
  expect(passStorageKey('event-1', undefined, fingerprint)).toBeNull();
  expect(passStorageKey('event-1', 'user-1', 'invalid')).toBeNull();
});

it('serves a valid pass until its exact expiry', async () => {
  const now = jest.spyOn(Date, 'now').mockReturnValue(2000);
  jest
    .mocked(SecureStore.getItemAsync)
    .mockResolvedValue(JSON.stringify({ ...scope, bootstrap: pass }));
  await expect(readPlayerPass('key', scope)).resolves.toEqual(pass);
  now.mockReturnValue(2001);
  await expect(readPlayerPass('key', scope)).resolves.toBeNull();
});

it('treats older unscoped records and records for another origin or rules version as misses', async () => {
  jest.spyOn(Date, 'now').mockReturnValue(2000);
  jest.mocked(SecureStore.getItemAsync).mockResolvedValue(JSON.stringify(pass));
  await expect(readPlayerPass('key', scope)).resolves.toBeNull();
  jest
    .mocked(SecureStore.getItemAsync)
    .mockResolvedValue(JSON.stringify({ ...scope, bootstrap: pass }));
  await expect(
    readPlayerPass('key', { ...scope, origin: 'https://different.example' })
  ).resolves.toBeNull();
  await expect(
    readPlayerPass('key', { ...scope, rulesVersion: 'rules-2' })
  ).resolves.toBeNull();
});

it('can recover with a new pass when secure storage is unreadable', async () => {
  jest
    .mocked(SecureStore.getItemAsync)
    .mockResolvedValueOnce('corrupt')
    .mockRejectedValueOnce(new Error('unavailable'));
  await expect(readPlayerPass('key', scope)).resolves.toBeNull();
  await expect(readPlayerPass('key', scope)).resolves.toBeNull();
});
