import { z } from 'zod';
import { quizManifestLeaderboardReaderSchema } from './quiz-leaderboard';

export const quizManifestResultRecoverySchema =
  quizManifestLeaderboardReaderSchema.extend({
    cancelledRoomId: z.string().optional(),
  });
