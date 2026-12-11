import type { AttemptRow } from './room-archive-store';
import type { RoomStorageBackend } from './sqlite-adapter';

export function readScoreboardOutbox(storage: RoomStorageBackend) {
  const pending = storage.exec<AttemptRow & { has_answer: number }>(
    `SELECT a.*, EXISTS (
           SELECT 1 FROM room_answers r WHERE r.attempt_id = a.attempt_id AND r.timeout = 0
         ) AS has_answer
         FROM room_scoreboard_outbox o
         INNER JOIN room_attempts a ON a.attempt_id = o.attempt_id
         WHERE a.status = 'submitted' AND a.submitted_at_ms IS NOT NULL
         ORDER BY o.attempt_id ASC`
  ).rows;
  // The caller drains the whole outbox, including timeout-only submissions.
  const competitive = pending.filter((row) => row.has_answer === 1);
  return { competitive, pending };
}

// Recovery can run while the delivery hook awaits the coordinator. Only
// acknowledge the version observed before that await, including eligibility.
export function acknowledgeScoreboardOutbox(
  storage: RoomStorageBackend,
  pending: (AttemptRow & { has_answer: number })[]
) {
  for (const row of pending) {
    storage.exec(
      `DELETE FROM room_scoreboard_outbox
       WHERE attempt_id = ?
         AND EXISTS (
           SELECT 1 FROM room_attempts a
           WHERE a.attempt_id = room_scoreboard_outbox.attempt_id
             AND a.score = ? AND a.submitted_at_ms = ?
             AND EXISTS (
               SELECT 1 FROM room_answers r
               WHERE r.attempt_id = a.attempt_id AND r.timeout = 0
             ) = ?
         )`,
      row.attempt_id,
      row.score,
      row.submitted_at_ms,
      row.has_answer
    );
  }
}
