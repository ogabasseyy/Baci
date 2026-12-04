import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { quizEdgeSessionStorage } from './quiz-edge-session-storage';

const session = { expectedUserId: 'owner', ticket: 'bqt1.example.sig' };
const raw = JSON.stringify(session);

beforeEach(() => {
  jest.clearAllMocks();
});

it('does not read unscoped legacy records for invalid SecureStore IDs', async () => {
  await expect(
    quizEdgeSessionStorage.read(
      'event',
      'invalid:event',
      'owner',
      JSON.parse,
      () => true
    )
  ).resolves.toBeUndefined();
  expect(SecureStore.getItemAsync).not.toHaveBeenCalled();
  expect(AsyncStorage.getItem).not.toHaveBeenCalled();
});

it('keeps a legacy item available for a later migration if secure storage is unavailable', async () => {
  jest.mocked(SecureStore.getItemAsync).mockResolvedValueOnce(null);
  jest.mocked(AsyncStorage.getItem).mockResolvedValueOnce(raw);
  jest
    .mocked(SecureStore.setItemAsync)
    .mockRejectedValueOnce(new Error('locked'));
  await expect(
    quizEdgeSessionStorage.read(
      'attempt',
      'attempt',
      'owner',
      JSON.parse,
      () => true
    )
  ).resolves.toBeUndefined();
  expect(AsyncStorage.removeItem).not.toHaveBeenCalled();
});
