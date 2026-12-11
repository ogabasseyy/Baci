import Ionicons from '@react-native-vector-icons/ionicons';
import { setAudioModeAsync, useAudioPlaylist } from 'expo-audio';
import { useEffect, useRef, useState } from 'react';
import { AppState, Platform, Pressable, Text, View } from 'react-native';
import nobodyDoesItBetter from '@/assets/quiz/audio/nobody-does-it-better.mp3';
import noDeyDisappointPartOne from '@/assets/quiz/audio/ogabassey-no-dey-disappoint-1.mp3';
import type { QuizCustomAudioTrack } from './QuizMusicPlayer';
import { createStyles } from './QuizMusicPlayerNative.styles';
import { QUIZ_STAGE_COLORS } from './quiz-stage-colors';

const QUIZ_MUSIC_VOLUME = 0.16;
const PLAYBACK_RECOVERY_INTERVAL_MS = 3_000;
const QUIZ_TRACKS = [
  { source: nobodyDoesItBetter, title: 'Nobody does it better' },
  {
    source: noDeyDisappointPartOne,
    title: 'Ogabassey No dey Disappoint 1',
  },
] as const;

interface QuizMusicPlayerNativeProps {
  customTrack?: QuizCustomAudioTrack | null;
  gameEndsIn?: string;
}

function safelyControlPlaylist(control: () => void) {
  try {
    control();
  } catch {
    // Expo Audio can release the native shared object before React cleanup.
  }
}

function configureQuizAudio() {
  return setAudioModeAsync({
    allowsRecording: false,
    interruptionMode: 'mixWithOthers',
    playsInSilentMode: true,
    shouldPlayInBackground: false,
    shouldRouteThroughEarpiece: false,
  });
}

export function QuizMusicPlayerNative({
  customTrack = null,
  gameEndsIn,
}: QuizMusicPlayerNativeProps) {
  const colors = QUIZ_STAGE_COLORS;
  const tracks = customTrack
    ? [
        { source: { uri: customTrack.url }, title: customTrack.title },
        ...QUIZ_TRACKS,
      ]
    : QUIZ_TRACKS;
  const [currentTrackIndex, setCurrentTrackIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(true);
  const playbackIntentRef = useRef(true);
  const [isAppActive, setIsAppActive] = useState(
    AppState.currentState !== 'background' &&
      AppState.currentState !== 'inactive'
  );
  const appIsActiveRef = useRef(isAppActive);
  const playlist = useAudioPlaylist({
    loop: 'all',
    sources: tracks.map((track) => track.source),
    updateInterval: 10_000,
  });
  const currentTrack = tracks[currentTrackIndex] ?? tracks[0];
  const styles = createStyles(colors);

  useEffect(() => {
    const subscription = playlist.addListener(
      'trackChanged',
      ({ currentIndex }) => setCurrentTrackIndex(currentIndex)
    );
    return () => subscription.remove();
  }, [playlist]);

  useEffect(() => {
    let cancelled = false;
    playlist.volume = QUIZ_MUSIC_VOLUME;

    void configureQuizAudio()
      .then(() => {
        if (!cancelled && playbackIntentRef.current && appIsActiveRef.current)
          safelyControlPlaylist(() => playlist.play());
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
      safelyControlPlaylist(() => playlist.pause());
    };
  }, [playlist]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      appIsActiveRef.current = nextState === 'active';
      setIsAppActive(appIsActiveRef.current);
      if (appIsActiveRef.current && playbackIntentRef.current) {
        safelyControlPlaylist(() => playlist.play());
        return;
      }
      safelyControlPlaylist(() => playlist.pause());
    });
    return () => subscription.remove();
  }, [playlist]);

  useEffect(() => {
    // Recover from iOS audio-session interruptions caused by video ads.
    if (Platform.OS !== 'ios' || !isPlaying || !isAppActive) return;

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
  }, [playlist, isPlaying, isAppActive]);

  return (
    <View accessibilityLabel="Quiz music" style={styles.musicBar}>
      <View style={styles.topRow}>
        {gameEndsIn ? (
          <View accessibilityLabel="Game deadline" style={styles.deadlinePill}>
            <Ionicons
              color={colors.warning}
              name="hourglass-outline"
              size={14}
            />
            <Text style={styles.deadlineLabel}>Ends in</Text>
            <Text style={styles.deadline}>{gameEndsIn}</Text>
          </View>
        ) : null}
        <Pressable
          accessibilityLabel={
            isPlaying ? 'Pause quiz music' : 'Play quiz music'
          }
          accessibilityRole="button"
          accessibilityState={{ selected: isPlaying }}
          hitSlop={8}
          onPress={() => {
            const nextIsPlaying = !isPlaying;
            playbackIntentRef.current = nextIsPlaying;
            setIsPlaying(nextIsPlaying);
            if (nextIsPlaying && appIsActiveRef.current)
              safelyControlPlaylist(() => playlist.play());
            else safelyControlPlaylist(() => playlist.pause());
          }}
          style={[
            styles.playButton,
            isPlaying ? styles.playButtonActive : undefined,
          ]}
        >
          <Ionicons
            color={isPlaying ? colors.warning : colors.textSecondary}
            name={isPlaying ? 'volume-high' : 'volume-mute'}
            size={16}
          />
          <Text style={styles.playButtonLabel}>
            {isPlaying ? 'Music On' : 'Music Off'}
          </Text>
          <Ionicons
            color={colors.text}
            name={isPlaying ? 'pause' : 'play'}
            size={14}
          />
        </Pressable>
      </View>
      <View
        accessibilityLabel={`Now playing ${currentTrack.title}`}
        style={styles.musicCopy}
      >
        <Ionicons color={colors.warning} name="musical-notes" size={14} />
        <Text numberOfLines={1} style={styles.musicTitle}>
          {currentTrack.title}
        </Text>
      </View>
      <View
        accessibilityLabel="Music playback progress"
        accessibilityRole="progressbar"
        style={styles.playbackTrack}
      >
        <View style={styles.playbackFill} />
      </View>
    </View>
  );
}
