import { z } from 'zod';

export const quizDashboardEventSchema = z.object({
  backend_mode: z.string().nullable().optional(),
  ends_at: z.string().nullable().optional(),
  id: z.string().min(1),
  mode: z.string().nullable().optional(),
  question_count: z.number().int().nonnegative().nullable().optional(),
  starts_at: z.string().nullable().optional(),
  status: z.string().min(1),
  time_per_question_seconds: z.number().int().positive().nullable().optional(),
  time_zone: z.string().nullable().optional(),
  title: z.string().min(1),
  updated_at: z.string().nullable().optional(),
});

export type QuizDashboardEvent = {
  backendMode: 'edge_rooms' | 'postgres';
  endsAt: string | null;
  id: string;
  mode: 'live' | 'test';
  questionCount: number | null;
  startsAt: string | null;
  status: string;
  timePerQuestionSeconds: number | null;
  timeZone: string | null;
  title: string;
  updatedAt: string | null;
};

export function normalizeQuizDashboardEvent(
  raw: unknown
): QuizDashboardEvent | null {
  const parsed = quizDashboardEventSchema.safeParse(raw);
  if (!parsed.success) return null;
  const row = parsed.data;
  return {
    backendMode: row.backend_mode === 'edge_rooms' ? 'edge_rooms' : 'postgres',
    endsAt: row.ends_at ?? null,
    id: row.id,
    mode: row.mode === 'live' ? 'live' : 'test',
    questionCount: row.question_count ?? null,
    startsAt: row.starts_at ?? null,
    status: row.status,
    timePerQuestionSeconds: row.time_per_question_seconds ?? null,
    timeZone: row.time_zone ?? null,
    title: row.title,
    updatedAt: row.updated_at ?? null,
  };
}
