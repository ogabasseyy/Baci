import { View, type ViewStyle } from 'react-native';
import { isQuizAudioAvailable } from './is-quiz-audio-available';

export interface QuizCustomAudioTrack {
  title: string;
  url: string;
}

interface QuizMusicEventAudio {
  audioTitle?: string | null;
  audioUrl?: string | null;
  sponsorName?: string | null;
}

export function resolveQuizCustomAudioTrack(
  event?: QuizMusicEventAudio
): QuizCustomAudioTrack | null {
  if (!event?.audioUrl) return null;
  return {
    title: event.audioTitle ?? event.sponsorName ?? 'Sponsor Jingle',
    url: event.audioUrl,
  };
}

interface QuizMusicPlayerProps {
  customTrack?: QuizCustomAudioTrack | null;
  gameEndsIn?: string;
}

export function QuizMusicPlayer({
  customTrack = null,
  gameEndsIn,
}: QuizMusicPlayerProps) {
  if (!isQuizAudioAvailable()) return null;

  const { QuizMusicPlayerNative } =
    require('./QuizMusicPlayerNative') as typeof import('./QuizMusicPlayerNative');
  return (
    <QuizMusicPlayerNative customTrack={customTrack} gameEndsIn={gameEndsIn} />
  );
}

export function QuizStageMusicBar({
  event,
  music,
  styles,
}: {
  event?: QuizMusicEventAudio;
  music: { gameEndsIn?: string; shouldPlay: boolean };
  styles: { musicContainer: ViewStyle };
}) {
  if (!music.shouldPlay) return null;
  return (
    <View style={styles.musicContainer}>
      <QuizMusicPlayer
        customTrack={resolveQuizCustomAudioTrack(event)}
        gameEndsIn={music.gameEndsIn}
      />
    </View>
  );
}
