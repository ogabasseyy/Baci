import { QuizRoomError } from './contracts';
import { resultEventIdSchema } from './schemas/result-event-id';

export function parseResultEventScope(url: URL): string | undefined {
  const eventId = url.searchParams.get('eventId');
  if (eventId === null) return;
  if (!resultEventIdSchema.safeParse(eventId).success) {
    throw new QuizRoomError('QUIZ_INVALID_INPUT', 'Invalid eventId', 400);
  }
  return eventId;
}
