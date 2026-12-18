import { logger } from '@/lib/logger';
import {
  handleInitRoomsWorkerResponse,
  pendingEdgeProvisioning,
} from './quiz-edge-provision-response';

export async function initializeQuizEdgeRooms({
  body,
  coordinatorSecret,
  edgeBaseUrl,
  fetchImpl,
  ...args
}: Omit<Parameters<typeof handleInitRoomsWorkerResponse>[0], 'response'> & {
  body: string;
  coordinatorSecret: string;
  edgeBaseUrl: string;
  fetchImpl: typeof fetch;
}) {
  // A lost acknowledgement can follow a committed freeze. Replay the same
  // request at most once when the Worker has not told us to wait.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await fetchImpl(
        `${edgeBaseUrl}/api/quiz/admin/init-rooms`,
        {
          body,
          headers: {
            Authorization: `Bearer ${coordinatorSecret}`,
            'Content-Type': 'application/json',
          },
          method: 'POST',
          signal: AbortSignal.timeout(10_000),
        }
      );
      const result = await handleInitRoomsWorkerResponse({
        ...args,
        response,
      });
      if (
        result.ok ||
        result.code !== pendingEdgeProvisioning.code ||
        result.retryAfter
      )
        return result;
    } catch {
      logger.error({
        event: 'quiz_edge_init_rooms_network_error',
        eventId: args.eventId,
        merchantId: args.merchantId,
        message:
          'Cloudflare Worker init-rooms request or acknowledgement failed',
      });
    }
  }
  return pendingEdgeProvisioning;
}
