import { QUIZ_DEFAULT_TIME_PER_QUESTION_SECONDS } from '@baci/shared/constants';
import Ionicons from '@react-native-vector-icons/ionicons';
import { Image } from 'expo-image';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import coinsImage from '@/assets/quiz/png/Coins.png';
import { createSafeBoundedImageSource } from '@/lib/safe-bounded-image-source';
import type { QuizEvent } from '@/services/quiz-types';
import type { createQuizLobbyStyles } from './QuizLobby.styles';
import {
  formatQuizClockWithDay,
  formatRemainingTime,
  getEventStartButtonText,
  getPrizeMomentLabel,
  quizLastEntryMs,
} from './QuizScreen.utils';
import { QuizSponsorBadge } from './QuizSponsorBadge';
import { QuizTicketBackdrop } from './QuizTicketBackdrop';
import { QUIZ_STAGE_COLORS, QUIZ_TILE } from './quiz-stage-colors';
import { useQuizEventTimer } from './use-quiz-event-timer';
import { useQuizServerClock } from './use-quiz-server-clock';

type QuizStyles = ReturnType<typeof createQuizLobbyStyles>;

interface QuizLobbyEventCardProps {
  event: QuizEvent;
  isSignedIn?: boolean;
  isResume: boolean;
  isStarting: boolean;
  locale?: string;
  onExpire?: () => void | Promise<void>;
  onEnterWaitingRoom?: () => void;
  onOpenRules: (requiresAcceptance: boolean) => void;
  onResume: () => void;
  onSignIn?: () => void;
  serverNow?: string;
  styles: QuizStyles;
}

export function QuizLobbyEventCard({
  event,
  isSignedIn = true,
  isResume,
  isStarting,
  locale,
  onExpire,
  onEnterWaitingRoom,
  onOpenRules,
  onResume,
  onSignIn,
  serverNow,
  styles,
}: QuizLobbyEventCardProps) {
  const colors = QUIZ_STAGE_COLORS;
  const [imageFailed, setImageFailed] = useState(false);
  const serverClock = useQuizServerClock(
    serverNow ?? null,
    serverNow && serverNow === event.serverNow
      ? event.serverNowReceivedAtMs
      : undefined
  );
  const live = event.status === 'active' || event.status === 'open';
  const { hasEnded, remainingSeconds } = useQuizEventTimer({
    eventEndsAt: event.endsAt,
    isActive: live,
    onExpire: () => {
      void onExpire?.();
    },
    shouldTick: live,
    serverClockOffsetMs: serverClock.offsetMs,
  });
  const deadlineHasEnded = Boolean(event.endsAt) && hasEnded;
  const effectiveStatus = deadlineHasEnded ? 'closed' : event.status;
  const isPlayable = effectiveStatus === 'open' || effectiveStatus === 'active';
  const isScheduled = effectiveStatus === 'scheduled';
  const isClosed = ['closed', 'completed', 'cancelled', 'finalizing'].includes(
    effectiveStatus
  );
  const entryMs = quizLastEntryMs(event) - serverClock.serverNowMs;
  const entriesClosed = isPlayable && !isResume && entryMs < 0;
  const showEntryTimer = !isResume && !entriesClosed;
  const canAct = (isPlayable && !entriesClosed) || isScheduled || isResume;
  const requiresSignIn = !isSignedIn && canAct;
  const buttonText = entriesClosed
    ? 'Entries closed'
    : requiresSignIn
      ? 'Sign in to play'
      : isResume
        ? getEventStartButtonText('active', isStarting, true)
        : isScheduled
          ? 'Enter waiting room'
          : getEventStartButtonText(effectiveStatus, isStarting);
  const condition = event.prizeProduct?.condition?.replace('_', ' ');

  return (
    <View
      accessibilityLabel={`Quiz event ${event.title}, prize ${event.prizeName}`}
      style={[styles.eventCard, isClosed ? styles.eventCardClosed : undefined]}
    >
      <View style={styles.eventTopline}>
        <Text style={styles.prizeMoment}>
          {isClosed
            ? 'Quiz ended'
            : getPrizeMomentLabel(
                event,
                new Date(serverClock.serverNowMs).toISOString()
              )}
        </Text>
        <View
          style={event.mode === 'test' ? styles.testBadge : styles.liveBadge}
        >
          <Text style={styles.badgeText}>
            {event.mode === 'test'
              ? 'TEST'
              : effectiveStatus === 'active'
                ? 'LIVE'
                : 'QUIZ'}
          </Text>
        </View>
      </View>

      {event.sponsorName ? (
        <QuizSponsorBadge
          sponsorLogoUrl={event.sponsorLogoUrl}
          sponsorName={event.sponsorName}
        />
      ) : null}

      <View style={styles.prizeStage}>
        <QuizTicketBackdrop color={QUIZ_TILE.background} />
        <View style={styles.prizeCopy}>
          {event.title.includes('·') ? (
            <Text style={styles.eventTitle}>
              {event.title.split('·')[0]?.trim()}
              {' · '}
              <Text style={styles.eventTitleAccent}>
                {event.title.split('·').slice(1).join('·').trim()}
              </Text>
            </Text>
          ) : (
            <Text style={styles.eventTitle}>{event.title}</Text>
          )}
          <Text numberOfLines={3} style={styles.eventPrize}>
            Win {event.prizeName}
          </Text>
          {condition ? (
            <Text style={styles.prizeCondition}>{condition}</Text>
          ) : null}
        </View>
        <View style={styles.prizeImageFrame}>
          <Image
            accessibilityLabel={`${event.prizeName} prize image`}
            autoplay={false}
            cachePolicy="memory-disk"
            contentFit="contain"
            onError={() => setImageFailed(true)}
            source={
              !imageFailed && event.prizeProduct?.imageUrl
                ? createSafeBoundedImageSource({
                    height: 150,
                    uri: event.prizeProduct.imageUrl,
                    width: 125,
                  })
                : coinsImage
            }
            style={styles.prizeImage}
          />
        </View>
      </View>

      {live && event.endsAt && !deadlineHasEnded ? (
        <View style={styles.countdownRow}>
          <View style={styles.livePulse} />
          <Text accessibilityRole="timer" style={styles.countdownValue}>
            {formatRemainingTime(
              showEntryTimer ? Math.ceil(entryMs / 1000) : remainingSeconds
            )}
          </Text>
          <Text style={styles.countdownLabel}>
            {showEntryTimer ? 'until entries close' : 'until quiz ends'}
          </Text>
        </View>
      ) : null}

      <View style={styles.timingStrip}>
        <View style={styles.timingItem}>
          <Ionicons
            name="help-circle-outline"
            size={14}
            color={colors.warning}
          />
          <Text style={styles.timingFact}>{event.questionCount} questions</Text>
        </View>
        <Text style={styles.timingDot}>•</Text>
        <View style={styles.timingItem}>
          <Ionicons name="timer-outline" size={14} color={colors.warning} />
          <Text style={styles.timingFact}>
            {event.timePerQuestionSeconds ??
              QUIZ_DEFAULT_TIME_PER_QUESTION_SECONDS}
            s each
          </Text>
        </View>
        <Text style={styles.timingDot}>•</Text>
        <View style={styles.timingItem}>
          <Ionicons name="time-outline" size={14} color={colors.warning} />
          <Text style={styles.timingFact}>
            {isClosed ? 'Closed' : 'Closes'}{' '}
            {formatQuizClockWithDay(
              event.endsAt,
              locale,
              event.timeZone,
              serverClock.serverNowMs
            )}
          </Text>
        </View>
      </View>

      <View style={canAct ? styles.primaryButtonBox : styles.disabledButtonBox}>
        <Pressable
          accessibilityLabel={`${buttonText} ${event.title}`}
          accessibilityRole="button"
          accessibilityState={{
            disabled: isStarting || !canAct,
          }}
          disabled={isStarting || !canAct}
          onPress={
            requiresSignIn
              ? onSignIn
              : isResume
                ? onResume
                : isScheduled
                  ? onEnterWaitingRoom
                  : () => onOpenRules(true)
          }
          style={styles.primaryButton}
        >
          <Text
            style={
              canAct ? styles.primaryButtonText : styles.disabledButtonText
            }
          >
            {buttonText}
          </Text>
        </Pressable>
      </View>
      {isPlayable ? (
        <Text style={styles.everySecond}>
          {entriesClosed
            ? 'There’s no longer time for a full question.'
            : 'Every second counts.'}
        </Text>
      ) : null}
      <Pressable
        accessibilityLabel={`View rules for ${event.title}`}
        accessibilityRole="button"
        onPress={() => onOpenRules(false)}
        style={styles.rulesLink}
      >
        <Ionicons
          name="information-circle-outline"
          size={17}
          color={colors.textSecondary}
        />
        <Text style={styles.rulesLinkText}>View rules</Text>
      </Pressable>
    </View>
  );
}
