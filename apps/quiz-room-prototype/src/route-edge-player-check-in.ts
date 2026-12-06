import { QuizRoomError } from './contracts';
import {
  type AdmissionRoomConfig,
  type CheckInEnv,
  edgePlayerCheckIn,
} from './edge-player-check-in';

export function routeEdgePlayerCheckIn(
  request: Request,
  path: string,
  env: CheckInEnv,
  room: (roomId: string) => {
    fetch(request: string, init: RequestInit): Promise<Response>;
  }
): Promise<Response> | null {
  const checkIn = /^\/api\/quiz\/events\/([\w-]+)\/check-in$/.exec(path);
  if (request.method !== 'POST' || !checkIn?.[1]) return null;
  if (env.QUIZ_EDGE_ADMISSION_ENABLED !== 'true')
    throw new QuizRoomError(
      'QUIZ_EDGE_ADMISSION_DISABLED',
      'Edge admission unavailable',
      503
    );
  return edgePlayerCheckIn(
    request,
    checkIn[1],
    env,
    async (roomId, subject) => {
      const response = await room(roomId).fetch(
        'https://room.internal/internal/admission-context',
        { method: 'POST', body: JSON.stringify(subject) }
      );
      if (response.status === 401)
        throw new QuizRoomError(
          'QUIZ_PASS_INVALID',
          'Refresh your quiz player pass',
          401
        );
      if (!response.ok)
        throw new QuizRoomError(
          response.status === 403
            ? 'QUIZ_FORBIDDEN'
            : 'QUIZ_CONTROL_STATE_STALE',
          'Quiz admission context unavailable',
          response.status === 403 ? 403 : 503
        );
      return response.json() as Promise<AdmissionRoomConfig>;
    }
  );
}
