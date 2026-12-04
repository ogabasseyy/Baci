import { z } from 'zod';
import { quizManifestLeaderboardReaderSchema } from './quiz-leaderboard';

export const quizManifestResultRecoverySchema =
  quizManifestLeaderboardReaderSchema.extend({
    cancelledRoomId: z
      .templateLiteral([z.uuid(), ':room-', z.string().regex(/[0-9]{4}/)])
      .optional(),
  });
