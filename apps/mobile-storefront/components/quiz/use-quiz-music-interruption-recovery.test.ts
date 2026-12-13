import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, renderHook } from '@testing-library/react-native';
import { setAudioModeAsync } from 'expo-audio';
import { useQuizMusicInterruptionRecovery } from './use-quiz-music-interruption-recovery';

jest.mock('expo-audio', () => ({
  setAudioModeAsync: jest.fn(),
}));

const configureAudio = jest.mocked(setAudioModeAsync);

function createRecoverySession() {
  const playbackIntentRef = { current: true };
  const appIsActiveRef = { current: true };
  const remove = jest.fn();
  const playlist = {
    addListener: jest.fn<
      (
        event: 'playlistStatusUpdate',
        onStatus: (status: { playing: boolean }) => void
      ) => {
        remove: () => void;
      }
    >(() => ({ remove })),
    isBuffering: false,
    isLoaded: true,
    playing: false,
    play: jest.fn(),
  };

  const hook = renderHook(() =>
    useQuizMusicInterruptionRecovery({
      appIsActiveRef,
      enabled: true,
      playbackIntentRef,
      playlist,
    })
  );

  return { hook, playlist, remove };
}

beforeEach(() => {
  jest.useFakeTimers();
  configureAudio.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  jest.useRealTimers();
});

it('coalesces native pause events while reapplying the audio mode', async () => {
  const { playlist } = createRecoverySession();
  const onStatus = playlist.addListener.mock.calls[0]?.[1];
  expect(onStatus).toBeDefined();

  // Reach the recovery window without firing the silent-pause watchdog first.
  jest.setSystemTime(Date.now() + 3_000);
  await act(async () => {
    onStatus?.({ playing: false });
    onStatus?.({ playing: false });
  });

  expect(configureAudio).toHaveBeenCalledTimes(1);
  expect(playlist.play).toHaveBeenCalledTimes(1);
});

it('removes the listener and ignores in-flight recovery after unmount', async () => {
  let completeAudioMode: (() => void) | undefined;
  configureAudio.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        completeAudioMode = resolve;
      })
  );
  const { hook, playlist, remove } = createRecoverySession();

  await act(() => jest.advanceTimersByTimeAsync(3_000));
  expect(configureAudio).toHaveBeenCalledTimes(1);
  hook.unmount();

  await act(async () => completeAudioMode?.());
  await act(() => jest.advanceTimersByTimeAsync(9_000));

  expect(remove).toHaveBeenCalledTimes(1);
  expect(configureAudio).toHaveBeenCalledTimes(1);
  expect(playlist.play).not.toHaveBeenCalled();
});
