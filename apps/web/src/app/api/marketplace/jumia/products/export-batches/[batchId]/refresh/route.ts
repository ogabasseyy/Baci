import { createJumiaHistoryRefreshPost } from './refresh-handler';

// Deliberately no provider or protected worker capability in production until
// the release owner authorizes an exact, independently bound private adapter.
export const POST = createJumiaHistoryRefreshPost();
