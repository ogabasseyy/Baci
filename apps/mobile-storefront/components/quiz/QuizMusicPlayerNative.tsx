import Ionicons from '@react-native-vector-icons/ionicons';
import { useAudioPlaylist } from 'expo-audio';
import { useEffect, useRef, useState } from 'react';
import { AppState, Pressable, Text, View } from 'react-native';
import nobodyDoesItBetter from '@/assets/quiz/audio/nobody-does-it-better.mp3';
import noDeyDisappointPartOne from '@/assets/quiz/audio/ogabassey-no-dey-disappoint-1.mp3';
import { configureQuizAudio } from './configure-quiz-audio';
import type { QuizCustomAudioTrack } from './QuizMusicPlayer';
import { createStyles } from './QuizMusicPlayerNative.styles';
import { QUIZ_MUSIC_VOLUME } from './quiz-music-constants';
import { QUIZ_STAGE_COLORS } from './quiz-stage-colors';
import { safelyControlPlaylist } from './safely-control-playlist';
import { useQuizMusicInterruptionRecovery } from './use-quiz-music-interruption-recovery';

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

  useQuizMusicInterruptionRecovery({
    appIsActiveRef,
    enabled: isPlaying && isAppActive,
    playbackIntentRef,
    playlist,
  });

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
