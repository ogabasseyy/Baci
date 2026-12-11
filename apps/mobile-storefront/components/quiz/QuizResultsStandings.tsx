import Ionicons from '@react-native-vector-icons/ionicons';
import { ActivityIndicator, Text, View } from 'react-native';
import type { QuizLeaderboard } from '@/services/quiz-types';
import { formatQuizStandingTime } from './format-quiz-standing-time';
import { QuizPlayerAvatar } from './QuizPlayerAvatar';
import type { createQuizStyles } from './QuizScreen.styles';
import { QuizStandingsPodium } from './QuizStandingsPodium';
import { buildQuizStandingsView } from './quiz-standings-view';

type QuizStyles = ReturnType<typeof createQuizStyles>;

interface QuizResultsStandingsProps {
  /** The player already submitted, so their own row is in flight to the live board. */
  awaitingSelfEntry?: boolean;
  /** Optimistic display name for the player while their own row is still syncing. */
  currentPlayerDisplayName?: string | null;
  leaderboard: QuizLeaderboard | null;
  leaderboardError: boolean;
  /** The server is holding the live board back; say so instead of spinning. */
  liveBoardHidden?: boolean;
  participantCount: number | null;
  styles: QuizStyles;
}

export function QuizResultsStandings({
  awaitingSelfEntry = false,
  currentPlayerDisplayName = null,
  leaderboard,
  leaderboardError,
  liveBoardHidden = false,
  participantCount,
  styles,
}: QuizResultsStandingsProps) {
  const { podium, rows, pointsBehindTopTen } =
    buildQuizStandingsView(leaderboard);
  const hasCurrentPlayerOnBoard = Boolean(
    leaderboard?.currentPlayer?.isCurrentCustomer ||
      podium.some((entry) => entry.isCurrentCustomer) ||
      rows.some((entry) => entry.isCurrentCustomer)
  );
  const showOptimisticSelfRow =
    awaitingSelfEntry &&
    !leaderboardError &&
    !liveBoardHidden &&
    !hasCurrentPlayerOnBoard;
  const hasOtherPlayersOnBoard = podium.length > 0 || rows.length > 0;
  const optimisticName = currentPlayerDisplayName?.trim() || 'You';
  const displayedParticipantCount = showOptimisticSelfRow
    ? Math.max(participantCount ?? 0, podium.length + rows.length + 1)
    : participantCount;

  // Entries carry no id and tied players can share a name, so a repeat
  // counter keeps every row's key distinct even on an exact tie.
  const repeats = new Map<string, number>();
  const keyedRows = rows.map((entry) => {
    const base = `${entry.rank}-${entry.displayName}`;
    const repeat = repeats.get(base) ?? 0;
    repeats.set(base, repeat + 1);
    return { entry, key: `${base}-${repeat}` };
  });

  return (
    <View style={styles.finalStandings}>
      <View style={styles.finalStandingsHeader}>
        <View>
          <Text style={styles.finalStandingsTitle}>
            {leaderboard?.status === 'published'
              ? 'Final standings'
              : 'Live standings'}
          </Text>
          {displayedParticipantCount != null ? (
            <Text style={styles.finalStandingsMeta}>
              {displayedParticipantCount}{' '}
              {displayedParticipantCount === 1 ? 'participant' : 'participants'}
            </Text>
          ) : null}
        </View>
        <Ionicons
          name="podium-outline"
          size={22}
          color={styles.finalStandingsTitle.color}
        />
      </View>
      {/* A fetch error wins: "reconnecting" and "opens at the end" must
          never show together. */}
      {!leaderboard && liveBoardHidden && !leaderboardError ? (
        <Text style={styles.standingsHidden}>
          Standings open when the quiz ends.
        </Text>
      ) : null}
      {!leaderboard &&
      !leaderboardError &&
      !liveBoardHidden &&
      !showOptimisticSelfRow ? (
        <ActivityIndicator
          accessibilityLabel="Loading standings"
          color={styles.finalStandingsTitle.color}
        />
      ) : null}
      <QuizStandingsPodium entries={podium} styles={styles} />
      {showOptimisticSelfRow ? (
        <View
          accessibilityLabel={`${optimisticName}, score pending`}
          style={[styles.finalStandingRow, styles.finalStandingCurrentRow]}
        >
          <Text style={styles.finalStandingRank}>#—</Text>
          <QuizPlayerAvatar
            accentColor={styles.finalStandingsTitle.color}
            displayName={optimisticName}
            surfaceColor={styles.finalStandingCurrentRow.backgroundColor}
          />
          <View style={styles.finalStandingIdentity}>
            <Text numberOfLines={1} style={styles.finalStandingName}>
              {optimisticName === 'You' ? 'You' : `${optimisticName}  (You)`}
            </Text>
            <Text style={styles.finalStandingTime}>Submitted</Text>
          </View>
          <Text style={styles.finalStandingScore}>Pending</Text>
        </View>
      ) : null}
      {keyedRows.map(({ entry, key }) => {
        const finishTime = formatQuizStandingTime(entry.totalTimeSeconds);
        return (
          <View
            key={key}
            accessibilityLabel={`Rank ${entry.rank}, ${entry.displayName}, score ${entry.score}`}
            style={[
              styles.finalStandingRow,
              entry.isCurrentCustomer
                ? styles.finalStandingCurrentRow
                : undefined,
            ]}
          >
            <Text style={styles.finalStandingRank}>#{entry.rank}</Text>
            <QuizPlayerAvatar
              accentColor={styles.finalStandingsTitle.color}
              displayName={entry.displayName}
              surfaceColor={styles.finalStandingCurrentRow.backgroundColor}
            />
            <View style={styles.finalStandingIdentity}>
              <Text numberOfLines={1} style={styles.finalStandingName}>
                {entry.displayName}
                {entry.isCurrentCustomer ? '  (You)' : ''}
              </Text>
              {finishTime ? (
                <Text style={styles.finalStandingTime}>{finishTime}</Text>
              ) : null}
            </View>
            <Text style={styles.finalStandingScore}>{entry.score} pts</Text>
          </View>
        );
      })}
      {showOptimisticSelfRow ? (
        <View style={styles.standingsSyncRow}>
          <ActivityIndicator
            accessibilityLabel={
              hasOtherPlayersOnBoard
                ? 'Updating rankings with your score'
                : 'Loading other player rankings'
            }
            color={styles.finalStandingsTitle.color}
            size="small"
          />
          <Text style={styles.eventMeta}>
            {hasOtherPlayersOnBoard
              ? 'Updating rankings with your score…'
              : 'Loading other player rankings…'}
          </Text>
        </View>
      ) : null}
      {pointsBehindTopTen !== null ? (
        <Text style={styles.standingsGap}>
          {pointsBehindTopTen === 0
            ? 'Level on points with the top 10'
            : `${pointsBehindTopTen} ${pointsBehindTopTen === 1 ? 'point' : 'points'} behind the top 10`}
        </Text>
      ) : null}
      {leaderboardError && !leaderboard ? (
        <Text style={styles.eventMeta}>
          Standings are reconnecting. Your result is safely recorded.
        </Text>
      ) : null}
    </View>
  );
}
