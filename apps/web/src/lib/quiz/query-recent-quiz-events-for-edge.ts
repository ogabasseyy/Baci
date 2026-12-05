import type { QuizFinalizationClient } from './quiz-edge-auto-publish-queries';

export function queryRecentQuizEventsForEdge(
  client: QuizFinalizationClient,
  nowMs: number
) {
  return client
    .from('quiz_events')
    .select('id, merchant_id, status, updated_at, ends_at')
    .eq('contract_version', 2)
    .in('status', ['scheduled', 'active', 'completed', 'cancelled'])
    .gte('ends_at', new Date(nowMs - 15 * 60 * 1_000).toISOString());
}
