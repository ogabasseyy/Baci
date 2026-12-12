import Ionicons from '@react-native-vector-icons/ionicons';
import { Text, View } from 'react-native';
import type { QuizV2LifecycleStatus } from '@/stores/quiz-recovery-envelope';
import type { createQuizStyles } from './QuizScreen.styles';

type QuizStyles = ReturnType<typeof createQuizStyles>;

interface QuizResultsHeroProps {
  isWinner: boolean;
  lifecycle: QuizV2LifecycleStatus;
  styles: QuizStyles;
  title: string;
}

export function QuizResultsHero({
  isWinner,
  lifecycle,
  styles,
  title,
}: QuizResultsHeroProps) {
  return (
    <>
      <View
        style={[
          styles.resultIcon,
          isWinner ? styles.resultIconWinner : undefined,
        ]}
      >
        <Ionicons
          name={
            lifecycle === 'pending_results'
              ? 'checkmark-circle-outline'
              : isWinner
                ? 'trophy'
                : 'trophy-outline'
          }
          size={30}
          color={
            isWinner
              ? styles.finalStandingsTitle.color
              : styles.resultTitle.color
          }
        />
      </View>
      <Text style={styles.resultTitle}>{title}</Text>
      {isWinner ? (
        <View style={styles.resultBadge}>
          <Ionicons
            name="sparkles"
            size={13}
            color={styles.resultBadgeText.color}
          />
          <Text style={styles.resultBadgeText}>Santa's SuperQuiz Champion</Text>
        </View>
      ) : null}
    </>
  );
}
