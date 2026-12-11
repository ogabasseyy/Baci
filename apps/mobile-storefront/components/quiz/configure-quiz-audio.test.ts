import { expect, it, jest } from '@jest/globals';
import { setAudioModeAsync } from 'expo-audio';
import { configureQuizAudio } from './configure-quiz-audio';

jest.mock('expo-audio', () => ({ setAudioModeAsync: jest.fn() }));

it('configures shared foreground playback with silent-mode support', async () => {
  await configureQuizAudio();

  expect(setAudioModeAsync).toHaveBeenCalledWith({
    allowsRecording: false,
    interruptionMode: 'mixWithOthers',
    playsInSilentMode: true,
    shouldPlayInBackground: false,
    shouldRouteThroughEarpiece: false,
  });
});

it('lets the caller handle a failed native audio setup', async () => {
  const error = new Error('Audio session busy');
  jest.mocked(setAudioModeAsync).mockRejectedValueOnce(error);

  await expect(configureQuizAudio()).rejects.toBe(error);
});
