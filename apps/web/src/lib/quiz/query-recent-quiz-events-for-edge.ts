import type { QuizFinalizationClient } from './quiz-edge-auto-publish-queries';

export function queryRecentQuizEventsForEdge(
  client: QuizFinalizationClient,
  nowMs: number,
  { startCandidatesOnly = false } = {}
) {
  // The schedule snapshot also carries origin-backed events and the active test flag.
  const query = client
    .from('quiz_events')
    .select('id, merchant_id, status, updated_at, ends_at, starts_at')
    .eq('contract_version', 2)
    .gte('ends_at', new Date(nowMs - 15 * 60 * 1_000).toISOString());
  return startCandidatesOnly
    ? query
        .in('status', ['scheduled', 'active'])
        .order('starts_at', { ascending: true })
    : query.in('status', ['scheduled', 'active', 'completed', 'cancelled']);
}
