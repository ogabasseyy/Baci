import type { QuizCustomAudioTrack } from './QuizMusicPlayer';

export interface QuizMusicEventAudio {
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
