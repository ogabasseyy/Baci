import { QUIZ_DEFAULT_TIME_PER_QUESTION_SECONDS } from '@baci/shared/constants';
import { useEffect, useState } from 'react';
import { FlatList, Pressable, Text, View } from 'react-native';
import { AdSlot } from '@/components/ads/AdSlot';
import { useModalDismissed } from '@/hooks/use-modal-dismissed';
import type { QuizEvent } from '@/services/quiz-types';
import { GadgetPatternBackground } from '../storefront/GadgetPatternBackground';
import { QuizGuideCard } from './QuizGuideCard';
import type { createQuizLobbyStyles } from './QuizLobby.styles';
import { QuizLobbyEventCard } from './QuizLobbyEventCard';
import { QuizMissionHero } from './QuizMissionHero';
import { QuizRulesModal } from './QuizRulesModal';
import { QuizWaitingRoom } from './QuizWaitingRoom';
import { QUIZ_STAGE_COLORS } from './quiz-stage-colors';

type QuizStyles = ReturnType<typeof createQuizLobbyStyles>;

interface QuizEventsListProps {
  events: QuizEvent[];
  fetchEvents?: () => Promise<QuizEvent[]>;
  focusedEventId?: string;
  isStarting: boolean;
  isSignedIn?: boolean;
  locale?: string;
  onEventsUpdated?: (events: QuizEvent[]) => void;
  onRefresh?: () => Promise<void>;
  onStart: (eventId: string, termsAccepted?: true) => void;
  onResume?: (eventId: string) => void;
  onSignIn?: () => void;
  resumeEventId?: string | null;
  serverNow?: string;
  styles: QuizStyles;
}

type RulesState = {
  action: 'start' | 'waiting';
  event: QuizEvent;
  requiresAcceptance: boolean;
} | null;

export function QuizEventsList({
  events,
  fetchEvents,
  focusedEventId,
  isStarting,
  isSignedIn = true,
  locale,
  onEventsUpdated,
  onRefresh,
  onStart,
  onResume,
  onSignIn,
  resumeEventId,
  serverNow,
  styles,
}: QuizEventsListProps) {
  const [rules, setRules] = useState<RulesState>(null);
  const [rulesVisible, setRulesVisible] = useState(false);
  const {
    isModalActive: isRulesModalActive,
    onModalDismiss: handleRulesDismissed,
  } = useModalDismissed(rulesVisible);
  const [waitingEvent, setWaitingEvent] = useState<QuizEvent | null>(null);
  const [displayEvents, setDisplayEvents] = useState(events);
  const lobbyEvents = focusedEventId
    ? displayEvents.filter(({ id }) => id === focusedEventId)
    : displayEvents;
  const colors = QUIZ_STAGE_COLORS;
  const isDark = true;

  const openRules = (nextRules: NonNullable<RulesState>) => {
    setRules(nextRules);
    setRulesVisible(true);
  };

  useEffect(() => {
    setDisplayEvents(events);
  }, [events]);

  if (waitingEvent) {
    return (
      <QuizWaitingRoom
        event={waitingEvent}
        locale={locale}
        onEventsUpdated={onEventsUpdated}
        onExit={() => setWaitingEvent(null)}
        onStart={(eventId, termsAccepted) => {
          setWaitingEvent(null);
          onStart(eventId, termsAccepted);
        }}
        refresh={async () => {
          if (!fetchEvents) return displayEvents;
          const latest = await fetchEvents();
          setDisplayEvents(latest);
          return latest;
        }}
      />
    );
  }

  return (
    <View style={styles.eventsList}>
      <View
        style={styles.patternBackground}
        testID="quiz-gadget-pattern-background"
      >
        <GadgetPatternBackground
          backgroundColor={colors.background}
          colorScheme={isDark ? 'dark' : 'light'}
          height={1100}
          opacity={isDark ? 0.1 : 0.09}
        />
      </View>
      <FlatList
        accessibilityLabel="Available quiz events"
        contentContainerStyle={styles.eventsListContent}
        data={lobbyEvents}
        extraData={`${isStarting}:${resumeEventId ?? ''}:${serverNow ?? ''}`}
        keyExtractor={(event) => event.id}
        ListEmptyComponent={
          <View style={styles.emptyState}>
            <Text style={styles.emptyStateTitle}>
              {isSignedIn
                ? focusedEventId
                  ? 'This quiz is no longer available.'
                  : 'No quiz events available.'
                : 'Sign in to see available quizzes.'}
            </Text>
            <Text style={styles.emptyStateText}>
              {isSignedIn
                ? focusedEventId
                  ? 'It may have ended or may be unavailable for your account.'
                  : 'Check back soon for the next chance to play.'
                : 'Create an account or sign in to join the next SuperQuiz.'}
            </Text>
            {!isSignedIn && onSignIn ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Sign in to play"
                onPress={onSignIn}
                style={[
                  styles.primaryButtonBox,
                  styles.primaryButton,
                  styles.emptyStateAction,
                ]}
              >
                <Text style={styles.primaryButtonText}>Sign in to play</Text>
              </Pressable>
            ) : null}
          </View>
        }
        ListFooterComponent={
          <>
            <QuizGuideCard />
            <QuizMissionHero />
            {isRulesModalActive ? null : (
              <AdSlot clearance="wide" placement="FOOTER_ANCHOR" />
            )}
          </>
        }
        ListHeaderComponent={
          isSignedIn &&
          (!focusedEventId || focusedEventId === resumeEventId) &&
          resumeEventId &&
          onResume &&
          !displayEvents.some((event) => event.id === resumeEventId) ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Recover quiz attempt"
              accessibilityState={{ disabled: isStarting }}
              disabled={isStarting}
              onPress={() => onResume(resumeEventId)}
              style={[styles.primaryButtonBox, styles.primaryButton]}
            >
              <Text style={styles.primaryButtonText}>Recover quiz attempt</Text>
            </Pressable>
          ) : undefined
        }
        onRefresh={onRefresh}
        refreshing={false}
        renderItem={({ item }) => (
          <QuizLobbyEventCard
            event={item}
            isSignedIn={isSignedIn}
            isResume={Boolean(onResume) && resumeEventId === item.id}
            isStarting={isStarting}
            locale={locale}
            onOpenRules={(requiresAcceptance) =>
              openRules({ action: 'start', event: item, requiresAcceptance })
            }
            onEnterWaitingRoom={() =>
              openRules({
                action: 'waiting',
                event: item,
                requiresAcceptance: true,
              })
            }
            onExpire={onRefresh}
            onResume={() => onResume?.(item.id)}
            onSignIn={onSignIn}
            serverNow={item.serverNow ?? serverNow}
            styles={styles}
          />
        )}
        showsVerticalScrollIndicator={false}
      />
      {rules && isRulesModalActive ? (
        <QuizRulesModal
          eventTitle={rules.event.title}
          onClose={() => setRulesVisible(false)}
          onConfirm={() => {
            setRulesVisible(false);
            if (rules.action === 'waiting') {
              setWaitingEvent(rules.event);
            } else {
              onStart(rules.event.id, true);
            }
          }}
          onDismissed={handleRulesDismissed}
          requiresAcceptance={rules.requiresAcceptance}
          timePerQuestionSeconds={
            rules.event.timePerQuestionSeconds ??
            QUIZ_DEFAULT_TIME_PER_QUESTION_SECONDS
          }
          visible={rulesVisible}
        />
      ) : null}
    </View>
  );
}
