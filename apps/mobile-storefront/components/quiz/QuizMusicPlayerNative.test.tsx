import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { setAudioModeAsync } from 'expo-audio';
import { AppState, type AppStateStatus } from 'react-native';
import { QuizMusicPlayerNative } from './QuizMusicPlayerNative';

const mockPlaylist = {
  addListener: jest.fn(),
  isBuffering: false,
  isLoaded: true,
  pause: jest.fn(() => {
    mockPlaylist.playing = false;
  }),
  play: jest.fn(() => {
    mockPlaylist.playing = true;
  }),
  playing: false,
  volume: 0,
};

jest.mock('expo-audio', () => ({
  setAudioModeAsync: jest.fn(),
  useAudioPlaylist: () => mockPlaylist,
}));
jest.mock('@/assets/quiz/audio/nobody-does-it-better.mp3', () => 1);
jest.mock('@/assets/quiz/audio/ogabassey-no-dey-disappoint-1.mp3', () => 2);

const originalAppState = AppState.currentState;
const mockSetAudioMode = jest.mocked(setAudioModeAsync);

describe('QuizMusicPlayerNative', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    AppState.currentState = 'active';
    mockPlaylist.playing = false;
    mockPlaylist.addListener.mockReturnValue({ remove: jest.fn() });
    mockSetAudioMode.mockResolvedValue(undefined);
  });

  afterEach(() => {
    AppState.currentState = originalAppState;
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('mixes quiz music with other audio and recovers from a silent native pause', async () => {
    render(<QuizMusicPlayerNative />);
    await act(() => Promise.resolve());

    expect(mockSetAudioMode).toHaveBeenCalledWith(
      expect.objectContaining({ interruptionMode: 'mixWithOthers' })
    );
    expect(mockPlaylist.play).toHaveBeenCalledTimes(1);

    mockPlaylist.playing = false;
    await act(async () => {
      await jest.advanceTimersByTimeAsync(3_000);
    });

    expect(mockSetAudioMode).toHaveBeenCalledTimes(2);
    expect(mockPlaylist.play).toHaveBeenCalledTimes(2);
  });

  it('backs off after failed audio recovery and tries again', async () => {
    render(<QuizMusicPlayerNative />);
    await act(() => Promise.resolve());
    mockPlaylist.playing = false;
    mockSetAudioMode.mockRejectedValueOnce(new Error('Audio session busy'));

    await act(() => jest.advanceTimersByTimeAsync(3_000));
    expect(mockSetAudioMode).toHaveBeenCalledTimes(2);
    expect(mockPlaylist.play).toHaveBeenCalledTimes(1);

    await act(() => jest.advanceTimersByTimeAsync(2_999));
    expect(mockSetAudioMode).toHaveBeenCalledTimes(2);

    await act(() => jest.advanceTimersByTimeAsync(1));
    expect(mockSetAudioMode).toHaveBeenCalledTimes(3);
    expect(mockPlaylist.play).toHaveBeenCalledTimes(2);
  });

  it('stops recovery while the app is in the background', async () => {
    let appStateListener: ((state: AppStateStatus) => void) | undefined;
    jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((type, handler) => {
        if (type === 'change') appStateListener = handler;
        return { remove: jest.fn() };
      });
    render(<QuizMusicPlayerNative />);
    await act(() => Promise.resolve());

    act(() => appStateListener?.('background'));
    await act(() => jest.advanceTimersByTimeAsync(9_000));

    expect(mockSetAudioMode).toHaveBeenCalledTimes(1);
    expect(mockPlaylist.play).toHaveBeenCalledTimes(1);
    expect(mockPlaylist.playing).toBe(false);
  });

  it('leaves the native player paused when music is turned off', async () => {
    render(<QuizMusicPlayerNative />);
    await act(() => Promise.resolve());
    fireEvent.press(screen.getByRole('button', { name: 'Pause quiz music' }));

    await act(async () => {
      await jest.advanceTimersByTimeAsync(9_000);
    });

    expect(mockPlaylist.play).toHaveBeenCalledTimes(1);
    expect(mockPlaylist.playing).toBe(false);
  });
});
