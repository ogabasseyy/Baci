import { StyleSheet } from 'react-native';
import type { QuizThemeColors } from './quiz-theme';

export function createStyles(colors: QuizThemeColors) {
  return StyleSheet.create({
    musicBar: {
      gap: 8,
      paddingVertical: 4,
    },
    topRow: {
      alignItems: 'center',
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
      justifyContent: 'center',
    },
    musicCopy: {
      alignItems: 'center',
      flexDirection: 'row',
      gap: 6,
      justifyContent: 'center',
      paddingHorizontal: 4,
    },
    deadlinePill: {
      alignItems: 'center',
      backgroundColor: colors.card,
      borderColor: colors.border,
      borderRadius: 999,
      borderWidth: 1,
      flexDirection: 'row',
      gap: 5,
      paddingHorizontal: 12,
      paddingVertical: 7,
    },
    deadlineLabel: {
      color: colors.textSecondary,
      fontFamily: 'Inter_600SemiBold',
      fontSize: 12,
    },
    deadline: {
      color: colors.warning,
      fontFamily: 'Inter_700Bold',
      fontSize: 13,
      fontVariant: ['tabular-nums'],
    },
    musicTitle: {
      color: colors.textSecondary,
      fontFamily: 'Inter_600SemiBold',
      fontSize: 12,
      flexShrink: 1,
    },
    playButton: {
      alignItems: 'center',
      backgroundColor: colors.card,
      borderColor: colors.border,
      borderRadius: 999,
      borderWidth: 1,
      flexDirection: 'row',
      gap: 6,
      minHeight: 34,
      paddingHorizontal: 14,
      paddingVertical: 6,
    },
    playButtonActive: {
      backgroundColor: colors.primaryLowOpacity,
      borderColor: colors.warning,
    },
    playButtonLabel: {
      color: colors.text,
      fontFamily: 'Inter_700Bold',
      fontSize: 12,
    },
    playbackTrack: {
      backgroundColor: colors.border,
      borderRadius: 999,
      height: 3,
      overflow: 'hidden',
    },
    playbackFill: {
      backgroundColor: colors.warning,
      borderRadius: 999,
      height: '100%',
      width: '38%',
    },
  });
}
