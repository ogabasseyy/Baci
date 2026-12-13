import Ionicons from '@react-native-vector-icons/ionicons';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { AdSlot } from '@/components/ads/AdSlot';
import { MODAL_DISMISS_FALLBACK_MS } from '@/constants/modal-dismiss';
import { useQuizRewardedBadge } from '@/hooks/use-quiz-rewarded-badge';
import { quizPlayerPrewarm } from '@/services/quiz-player-prewarm';
import type { QuizEvent } from '@/services/quiz-types';
import { useAuthStore } from '@/stores/auth-store';
import { QuizAdBreakNotice } from './QuizAdBreakNotice';
import { QuizRewardedBadgeOffer } from './QuizRewardedBadgeOffer';
import { QuizRulesModal } from './QuizRulesModal';
import { formatQuizClock, formatRemainingTime } from './QuizScreen.utils';
import { QuizSponsorBadge } from './QuizSponsorBadge';
import { QuizTicketBackdrop } from './QuizTicketBackdrop';
import { createQuizWaitingRoomStyles } from './QuizWaitingRoom.styles';
import { QUIZ_STAGE_COLORS, QUIZ_TILE } from './quiz-stage-colors';
import {
  type QuizWaitingRoomState,
  useQuizWaitingRoom,
} from './use-quiz-waiting-room';

interface QuizWaitingRoomProps {
  event: QuizEvent;
  locale?: string;
  onEventsUpdated?: (events: QuizEvent[]) => void;
  onExit: () => void;
  onStart: (eventId: string, termsAccepted: true) => void;
  refresh: () => Promise<QuizEvent[]>;
}

export function QuizWaitingRoom({
  event,
  locale,
  onEventsUpdated,
  onExit,
  onStart,
  refresh,
}: QuizWaitingRoomProps) {
  const colors = QUIZ_STAGE_COLORS;
  const styles = createQuizWaitingRoomStyles(colors);
  const userId = useAuthStore((state) => state.user?.id ?? null);
  useEffect(() => {
    if (
      process.env.EXPO_PUBLIC_QUIZ_EDGE_ADMISSION_ENABLED === 'true' &&
      userId &&
      event.edgeAdmissionEnabled === true &&
      event.mode === 'live' &&
      event.backendMode === 'edge_rooms' &&
      event.rulesVersion
    ) {
      void quizPlayerPrewarm.prewarmQuizPlayerPass(
        event.id,
        userId,
        event.rulesVersion
      );
    }
  }, [
    event.id,
    event.mode,
    event.backendMode,
    event.edgeAdmissionEnabled,
    event.rulesVersion,
    userId,
  ]);
  const [rulesVisible, setRulesVisible] = useState(false);
  // iOS keeps the native rules modal rendered through its dismissal
  // animation. Track dismissal separately so the base slot stays withheld
  // until the modal-owned slot is actually gone.
  const [rulesDismissed, setRulesDismissed] = useState(true);
  // Mirrors the rewarded watch flag (declared below) so the waiting-room
  // hook can hold a start boundary behind the rewarded ad: the transition
  // effect below guarantees the flush runs even with no other renders.
  const [rewardedWatching, setRewardedWatching] = useState(false);
  const waitingRoom: QuizWaitingRoomState = useQuizWaitingRoom({
    event,
    onEventsUpdated,
    onExit,
    onStart,
    refresh,
    // A pending interstitial must never present over the rules modal or its
    // dismissal animation.
    suspended: rulesVisible || !rulesDismissed,
    isRewardedAdActive: rewardedWatching,
  });

  useEffect(() => {
    if (rulesVisible || rulesDismissed) return undefined;
    const fallback = setTimeout(
      () => setRulesDismissed(true),
      MODAL_DISMISS_FALLBACK_MS
    );
    return () => clearTimeout(fallback);
  }, [rulesVisible, rulesDismissed]);
  const openRules = () => {
    setRulesDismissed(false);
    setRulesVisible(true);
  };
  const closeRules = () => {
    setRulesVisible(false);
  };
  const currentEvent = waitingRoom.event;
  const timePerQuestion = currentEvent.timePerQuestionSeconds ?? 10;
  const rewardedBadge = useQuizRewardedBadge({
    eventId: currentEvent.id,
    eventTitle: currentEvent.title,
    remainingSeconds: waitingRoom.remainingSeconds,
    status: currentEvent.status,
    userId,
  });

  useEffect(() => {
    setRewardedWatching(rewardedBadge.isWatching);
  }, [rewardedBadge.isWatching]);

  return (
    <View
      accessibilityLabel={`Waiting room for ${currentEvent.title}`}
      style={styles.screen}
    >
      <ScrollView
        accessibilityLabel="Scrollable waiting room"
        contentContainerStyle={styles.scrollContent}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        style={styles.scrollView}
      >
        <View style={styles.card}>
          {currentEvent.sponsorName ? (
            <QuizSponsorBadge
              sponsorLogoUrl={currentEvent.sponsorLogoUrl}
              sponsorName={currentEvent.sponsorName}
            />
          ) : null}
          <Text style={styles.eyebrow}>Waiting room</Text>
          <Text style={styles.title}>{currentEvent.title}</Text>
          {currentEvent.sponsorTagline ? (
            <Text style={styles.sponsorTagline}>
              {currentEvent.sponsorTagline}
            </Text>
          ) : null}
          <View style={styles.countdownBlock}>
            <View style={styles.countdownLabelRow}>
              <Ionicons
                color={colors.warning}
                name="hourglass-outline"
                size={15}
              />
              <Text style={styles.countdownLabel}>Starts in</Text>
            </View>
            <Text accessibilityRole="timer" style={styles.countdown}>
              {formatRemainingTime(waitingRoom.remainingSeconds)}
            </Text>
          </View>
          <View style={styles.prizeTicket}>
            <QuizTicketBackdrop color={QUIZ_TILE.background} />
            <Ionicons color="#D97706" name="trophy" size={26} />
            <View style={styles.prizeTicketCopy}>
              <Text style={styles.prizeTicketLabel}>The prize</Text>
              <Text numberOfLines={2} style={styles.prize}>
                Win {currentEvent.prizeName}
              </Text>
            </View>
          </View>
          <View style={styles.meta}>
            <View style={styles.metaRow}>
              <Ionicons color={colors.warning} name="time-outline" size={16} />
              <Text style={styles.metaText}>
                Scheduled for{' '}
                {formatQuizClock(
                  currentEvent.startsAt,
                  locale,
                  currentEvent.timeZone
                )}
              </Text>
            </View>
            <View style={styles.metaRow}>
              <Ionicons
                color={colors.warning}
                name="help-circle-outline"
                size={16}
              />
              <Text style={styles.metaText}>
                {currentEvent.questionCount} questions
              </Text>
            </View>
            <View style={styles.metaRow}>
              <Ionicons color={colors.warning} name="timer-outline" size={16} />
              <Text style={styles.metaText}>
                {currentEvent.timerMode === 'total_time_only'
                  ? 'Total round countdown (no per-question cutoff)'
                  : `${timePerQuestion}s per question`}
              </Text>
            </View>
          </View>
          {currentEvent.studyNotes && currentEvent.studyNotes.length > 0 ? (
            <View accessibilityLabel="Study card" style={styles.studyCard}>
              <View style={styles.studyCardHeader}>
                <Ionicons
                  color={colors.warning}
                  name="book-outline"
                  size={16}
                />
                <Text style={styles.studyCardTitle}>
                  Study before the round
                </Text>
              </View>
              {(() => {
                const seen = new Map<string, number>();
                return currentEvent.studyNotes.map((note) => {
                  const count = (seen.get(note) ?? 0) + 1;
                  seen.set(note, count);
                  return (
                    <View key={`${note}-${count}`} style={styles.studyNoteRow}>
                      <Text style={styles.studyNoteBullet}>•</Text>
                      <Text style={styles.studyNoteText}>{note}</Text>
                    </View>
                  );
                });
              })()}
            </View>
          ) : null}
          <QuizRewardedBadgeOffer {...rewardedBadge} />
          {waitingRoom.error ? (
            <Text style={styles.error}>{waitingRoom.error}</Text>
          ) : null}
          {/* While the rewarded ad loads, opening rules would let its LOADED
              callback present over the modal — hold the button until the
              watch settles. */}
          <Pressable
            accessibilityLabel="View quiz rules"
            accessibilityRole="button"
            accessibilityState={{ disabled: rewardedBadge.isWatching }}
            disabled={rewardedBadge.isWatching}
            onPress={openRules}
            style={styles.primaryButton}
          >
            <Text style={styles.primaryButtonText}>View rules</Text>
          </Pressable>
          <Pressable
            accessibilityLabel="Leave waiting room"
            accessibilityRole="button"
            onPress={onExit}
            style={styles.secondaryButton}
          >
            <Text style={styles.secondaryButtonText}>Leave waiting room</Text>
          </Pressable>
        </View>
        {/* The rules modal mounts its own FOOTER_ANCHOR slot; unmount this
            one while it is visible so only one banner request is live per
            logical placement and delivery attributes to the visible screen.
            A presented pre-quiz interstitial or rewarded ad likewise owns
            the full screen: withhold the banner until it closes so nothing
            requests or refreshes while completely obscured. */}
        {rulesVisible ||
        !rulesDismissed ||
        waitingRoom.isAdBreakNoticeVisible ||
        waitingRoom.isFullscreenAdActive ||
        rewardedBadge.isWatching ? null : (
          <AdSlot placement="FOOTER_ANCHOR" />
        )}
      </ScrollView>
      {waitingRoom.isAdBreakNoticeVisible ? <QuizAdBreakNotice /> : null}
      <QuizRulesModal
        eventTitle={currentEvent.title}
        onClose={closeRules}
        onConfirm={closeRules}
        onDismissed={() => setRulesDismissed(true)}
        requiresAcceptance={false}
        timePerQuestionSeconds={timePerQuestion}
        visible={rulesVisible}
      />
    </View>
  );
}
