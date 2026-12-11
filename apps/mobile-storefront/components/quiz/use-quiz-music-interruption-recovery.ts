import { setAudioModeAsync } from 'expo-audio';
import { type RefObject, useEffect } from 'react';
import { Platform } from 'react-native';

const PLAYBACK_RECOVERY_INTERVAL_MS = 3_000;

interface QuizMusicRecoveryPlaylist {
  addListener(
    event: 'playlistStatusUpdate',
    listener: (status: { playing: boolean }) => void
  ): { remove(): void };
  isBuffering: boolean;
  isLoaded: boolean;
  playing: boolean;
  play(): void;
}

interface QuizMusicInterruptionRecoveryOptions {
  appIsActiveRef: RefObject<boolean>;
  enabled: boolean;
  playbackIntentRef: RefObject<boolean>;
  playlist: QuizMusicRecoveryPlaylist;
}

export function safelyControlPlaylist(control: () => void) {
  try {
    control();
  } catch {
    // Expo Audio can release the native shared object before React cleanup.
  }
}

export function configureQuizAudio() {
  return setAudioModeAsync({
    allowsRecording: false,
    interruptionMode: 'mixWithOthers',
    playsInSilentMode: true,
    shouldPlayInBackground: false,
    shouldRouteThroughEarpiece: false,
  });
}

export function useQuizMusicInterruptionRecovery({
  appIsActiveRef,
  enabled,
  playbackIntentRef,
  playlist,
}: QuizMusicInterruptionRecoveryOptions): void {
  useEffect(() => {
    // Recover from iOS audio-session interruptions caused by video ads.
    if (Platform.OS !== 'ios' || !enabled) return;

    let cancelled = false;
    let recoveryPending = false;
    let nextRecoveryAt = Date.now() + PLAYBACK_RECOVERY_INTERVAL_MS;
    const canRecoverPlayback = () =>
      !cancelled && playbackIntentRef.current && appIsActiveRef.current;
    const recoverPlayback = () => {
      if (
        !canRecoverPlayback() ||
        recoveryPending ||
        Date.now() < nextRecoveryAt
      ) {
        return;
      }

      safelyControlPlaylist(() => {
        if (playlist.playing || playlist.isBuffering || !playlist.isLoaded)
          return;
        nextRecoveryAt = Date.now() + PLAYBACK_RECOVERY_INTERVAL_MS;
        recoveryPending = true;
        void configureQuizAudio()
          .then(() => {
            if (canRecoverPlayback() && !playlist.playing) playlist.play();
          })
          .catch(() => undefined)
          .finally(() => {
            recoveryPending = false;
          });
      });
    };
    const subscription = playlist.addListener(
      'playlistStatusUpdate',
      ({ playing }) => {
        if (!playing) recoverPlayback();
      }
    );
    // iOS can stop the time observer with the player without emitting a final
    // paused status event. Check the native state while the user wants music.
    const timer = setInterval(recoverPlayback, PLAYBACK_RECOVERY_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
      subscription.remove();
    };
  }, [appIsActiveRef, enabled, playbackIntentRef, playlist]);
}
