import { View, type ViewStyle } from 'react-native';
import { QuizMusicPlayer } from './QuizMusicPlayer';
import {
  type QuizMusicEventAudio,
  resolveQuizCustomAudioTrack,
} from './resolve-quiz-custom-audio-track';

export function QuizStageMusicBar({
  event,
  hideTimer = false,
  music,
  styles,
}: {
  event?: QuizMusicEventAudio;
  hideTimer?: boolean;
  music: { gameEndsIn?: string; shouldPlay: boolean };
  styles: { musicContainer: ViewStyle };
}) {
  if (!music.shouldPlay) return null;
  return (
    <View style={styles.musicContainer}>
      <QuizMusicPlayer
        customTrack={resolveQuizCustomAudioTrack(event)}
        gameEndsIn={hideTimer ? undefined : music.gameEndsIn}
      />
    </View>
  );
}
