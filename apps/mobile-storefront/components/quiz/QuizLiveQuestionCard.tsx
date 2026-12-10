import Ionicons from '@react-native-vector-icons/ionicons';
import { useRef, useState } from 'react';
import { Pressable, Text, useWindowDimensions, View } from 'react-native';
import type { QuizTimerMode, QuizV2Attempt } from '@/services/quiz-types';
import type { createQuizStyles } from './QuizScreen.styles';
import { QuizSponsorBadge } from './QuizSponsorBadge';
import { QuizTicketBackdrop } from './QuizTicketBackdrop';
import {
  getQuizAnswerAccent,
  QUIZ_TILE,
  shouldUseQuizAnswerGrid,
} from './quiz-stage-colors';
import { useQuizEventTimer } from './use-quiz-event-timer';
import { useQuizQuestionTimer } from './use-quiz-question-timer';
import { useQuizServerClock } from './use-quiz-server-clock';

type QuizStyles = ReturnType<typeof createQuizStyles>;

interface QuizLiveQuestionCardProps {
  attempt: QuizV2Attempt;
  isSubmitting?: boolean;
  lockedOptionId: string | null;
  onAnswer: (optionId: string) => void;
  onEventExpire?: () => void;
  onRetryEventExpire?: () => void;
  onRetryLockedAnswer?: () => void;
  expiryRetryable?: boolean;
  sponsorLogoUrl?: string | null;
  sponsorName?: string | null;
  styles: QuizStyles;
  timerMode?: QuizTimerMode;
}

export function QuizLiveQuestionCard({
  attempt,
  isSubmitting = false,
  lockedOptionId,
  onAnswer,
  onEventExpire = () => undefined,
  onRetryEventExpire,
  onRetryLockedAnswer,
  sponsorLogoUrl = null,
  sponsorName = null,
  styles,
  timerMode = 'per_question',
  expiryRetryable = false,
}: QuizLiveQuestionCardProps) {
  const isTotalTimeOnly = timerMode === 'total_time_only';
  const question = attempt.question;
  const [pressedAnswer, setPressedAnswer] = useState<{
    questionId: string;
    optionId: string;
  } | null>(null);
  const { width: windowWidth } = useWindowDimensions();
  const universalExpiryStartedRef = useRef(false);
  const questionIdRef = useRef(question?.id ?? null);
  if (questionIdRef.current !== (question?.id ?? null)) {
    questionIdRef.current = question?.id ?? null;
    universalExpiryStartedRef.current = false;
  }
  const { offsetMs } = useQuizServerClock(attempt.serverNow);
  const eventTimer = useQuizEventTimer({
    eventEndsAt: attempt.eventEndsAt,
    isActive: attempt.status === 'in_progress',
    onExpire: () => {
      universalExpiryStartedRef.current = true;
      onEventExpire();
    },
    shouldTick: isTotalTimeOnly && attempt.status === 'in_progress',
    serverClockOffsetMs: offsetMs,
  });
  const questionTimer = useQuizQuestionTimer({
    deadlineAt: question?.deadlineAt,
    eventEndsAt: attempt.eventEndsAt,
    hasSelection: lockedOptionId !== null,
    isActive:
      !isTotalTimeOnly &&
      attempt.status === 'in_progress' &&
      Boolean(question) &&
      !isSubmitting,
    onExpire: () => {
      if (!universalExpiryStartedRef.current) onAnswer('__timeout_no_answer__');
    },
    questionId: question?.id ?? null,
    serverClockOffsetMs: offsetMs,
    timeLimitSeconds: question?.timeLimitSeconds ?? 0,
  });

  if (!question) return null;

  const progressPercent = Math.min(
    100,
    Math.max(0, (question.index / Math.max(1, question.total)) * 100)
  );
  const displayedSeconds = isTotalTimeOnly
    ? eventTimer.remainingSeconds
    : questionTimer.remainingSeconds;
  const isUrgent = isTotalTimeOnly
    ? displayedSeconds <= 10
    : displayedSeconds <= 3;
  const formattedTimerLabel = isTotalTimeOnly
    ? `${Math.floor(displayedSeconds / 60)}:${String(displayedSeconds % 60).padStart(2, '0')} left`
    : `${displayedSeconds}s left`;
  const useGrid = shouldUseQuizAnswerGrid(
    question.options.map((option) => option.label),
    windowWidth
  );
  const timerColor = isUrgent
    ? styles.timerBadgeUrgentText.color
    : styles.timerBadgeText.color;

  return (
    <View style={styles.questionCard}>
      <View style={styles.questionHeader}>
        <View style={styles.questionPosition}>
          <Text style={styles.questionEyebrow}>QUESTION {question.index}</Text>
          <Text style={styles.questionCount}>of {question.total}</Text>
        </View>
        <View
          style={[
            styles.timerBadge,
            isUrgent ? styles.timerBadgeUrgent : undefined,
          ]}
        >
          <Ionicons
            name={isTotalTimeOnly ? 'hourglass-outline' : 'timer-outline'}
            size={18}
            color={timerColor}
          />
          <Text
            accessibilityRole="timer"
            style={[
              styles.timerBadgeText,
              isUrgent ? styles.timerBadgeUrgentText : undefined,
            ]}
          >
            {formattedTimerLabel}
          </Text>
        </View>
      </View>
      <View
        accessibilityLabel={`Question ${question.index} of ${question.total}`}
        accessibilityRole="progressbar"
        accessibilityValue={{
          max: question.total,
          min: 1,
          now: question.index,
        }}
        style={styles.progressTrack}
      >
        <View style={[styles.progressFill, { width: `${progressPercent}%` }]} />
      </View>
      <Text style={styles.question}>{question.prompt}</Text>
      <View
        style={useGrid ? styles.answersGrid : styles.answersList}
        testID={useGrid ? 'quiz-answers-grid' : 'quiz-answers-list'}
      >
        {question.options.map((option, index) => {
          const selected = lockedOptionId === option.id;
          const disabled =
            expiryRetryable || lockedOptionId !== null || isSubmitting;
          return (
            <Pressable
              key={option.id}
              accessibilityLabel={`Answer ${option.label}`}
              accessibilityRole="button"
              accessibilityState={{ disabled, selected }}
              disabled={disabled}
              onPress={() => onAnswer(option.id)}
              onPressIn={() =>
                setPressedAnswer({
                  questionId: question.id,
                  optionId: option.id,
                })
              }
              onPressOut={() => setPressedAnswer(null)}
              onBlur={() => setPressedAnswer(null)}
              style={[
                styles.answerTile,
                useGrid ? styles.answerTileGrid : styles.answerTileRow,
                disabled && !selected ? styles.answerTileDisabled : undefined,
                !disabled &&
                pressedAnswer?.questionId === question.id &&
                pressedAnswer.optionId === option.id
                  ? styles.answerTilePressed
                  : undefined,
              ]}
            >
              <QuizTicketBackdrop
                color={
                  selected ? QUIZ_TILE.selectedBackground : QUIZ_TILE.background
                }
              />
              <Text
                style={[
                  styles.answerTileLetter,
                  { backgroundColor: getQuizAnswerAccent(index) },
                ]}
              >
                {String.fromCharCode(65 + index)}
              </Text>
              {/* No line cap: a tile grows with its text (and its row with
                  it), so an answer is never cut off on any platform. The
                  grid rule in quiz-stage-colors keeps that growth small. */}
              <Text
                style={[
                  styles.answerTileText,
                  useGrid
                    ? styles.answerTileTextGrid
                    : styles.answerTileTextRow,
                ]}
              >
                {option.label}
              </Text>
              {selected ? (
                <View style={styles.answerTileCheck}>
                  <Ionicons
                    name="checkmark-circle"
                    size={22}
                    color={getQuizAnswerAccent(index)}
                  />
                </View>
              ) : null}
            </Pressable>
          );
        })}
      </View>
      {expiryRetryable ? (
        <>
          <Text style={styles.eventMeta}>
            We could not confirm the quiz end. Retry to see your results.
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Retry ending quiz"
            onPress={onRetryEventExpire}
            style={styles.primaryButton}
          >
            <Text style={styles.primaryButtonText}>Retry ending quiz</Text>
          </Pressable>
        </>
      ) : onRetryLockedAnswer && lockedOptionId && !isSubmitting ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Retry saving answer"
          onPress={onRetryLockedAnswer}
          style={styles.primaryButton}
        >
          <Text style={styles.primaryButtonText}>Retry</Text>
        </Pressable>
      ) : null}
      {!isSubmitting ? (
        <View style={styles.answerHintRow}>
          <Ionicons
            name="lock-closed-outline"
            size={14}
            color={styles.answerHint.color}
          />
          <Text style={styles.answerHint}>Your first tap is final</Text>
        </View>
      ) : null}
      {sponsorName ? (
        <QuizSponsorBadge
          compact
          sponsorLogoUrl={sponsorLogoUrl}
          sponsorName={sponsorName}
        />
      ) : null}
    </View>
  );
}
