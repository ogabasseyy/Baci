import { View, type ViewStyle } from 'react-native';
import { type QuizCustomAudioTrack, QuizMusicPlayer } from './QuizMusicPlayer';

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
