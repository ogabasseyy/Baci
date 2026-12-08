import { z } from 'zod';

const quizEventSettingsSchema = z
  .object({
    prize_name: z.string().nullable().optional(),
    quiz_mode: z.string().nullable().optional(),
    time_limit_seconds: z.number().int().positive().nullable().optional(),
  })
  .passthrough()
  .nullable()
  .optional();

export const quizDashboardEventSchema = z.object({
  backend_mode: z.string().nullable().optional(),
  ends_at: z.string().nullable().optional(),
  id: z.string().min(1),
  settings: quizEventSettingsSchema,
  starts_at: z.string().nullable().optional(),
  status: z.string().min(1),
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
  const settings = row.settings ?? null;
  return {
    backendMode: row.backend_mode === 'edge_rooms' ? 'edge_rooms' : 'postgres',
    endsAt: row.ends_at ?? null,
    id: row.id,
    mode: settings?.quiz_mode === 'live' ? 'live' : 'test',
    questionCount: null,
    startsAt: row.starts_at ?? null,
    status: row.status,
    timePerQuestionSeconds: settings?.time_limit_seconds ?? null,
    timeZone: null,
    title: row.title,
    updatedAt: row.updated_at ?? null,
  };
}
