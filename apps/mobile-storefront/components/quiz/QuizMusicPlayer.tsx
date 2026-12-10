import { isQuizAudioAvailable } from './is-quiz-audio-available';

export interface QuizCustomAudioTrack {
  title: string;
  url: string;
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
