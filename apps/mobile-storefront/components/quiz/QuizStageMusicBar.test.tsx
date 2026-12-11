import { describe, expect, it, jest } from '@jest/globals';
import { render, screen } from '@testing-library/react-native';
import { QuizStageMusicBar } from './QuizStageMusicBar';

jest.mock('./QuizMusicPlayer', () => {
  const { Text } = require('react-native');
  return {
    QuizMusicPlayer: ({ gameEndsIn }: { gameEndsIn?: string }) => (
      <Text testID="music-player-timer">{gameEndsIn ?? 'hidden'}</Text>
    ),
  };
});

describe('QuizStageMusicBar', () => {
  it('passes gameEndsIn when hideTimer is false', () => {
    render(
      <QuizStageMusicBar
        music={{ gameEndsIn: '0:39', shouldPlay: true }}
        styles={{ musicContainer: {} }}
      />
    );
    expect(screen.getByTestId('music-player-timer')).toHaveTextContent('0:39');
  });

  it('hides the duplicate top timer when hideTimer is true', () => {
    render(
      <QuizStageMusicBar
        hideTimer
        music={{ gameEndsIn: '0:39', shouldPlay: true }}
        styles={{ musicContainer: {} }}
      />
    );
    expect(screen.getByTestId('music-player-timer')).toHaveTextContent(
      'hidden'
    );
  });
});
