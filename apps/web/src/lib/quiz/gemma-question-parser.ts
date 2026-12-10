import { z } from 'zod';
import { QuizGenerationInvalidOutputError } from '@/lib/quiz/quiz-generation-errors';
import {
  type GeneratedQuizQuestion,
  generatedQuizOptionSchema,
  generatedQuizQuestionsSchema,
} from '@/schemas/quiz';

const DEFAULT_OPTION_IDS = ['a', 'b', 'c', 'd', 'e', 'f'];

function stripJsonFence(content: string): string {
  return content
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
}

function getFallbackOptionId(index: number): string {
  return DEFAULT_OPTION_IDS[index] ?? String(index + 1);
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function getStringField(
  value: Record<string, unknown>,
  field: string
): string | undefined {
  const candidate = value[field];
  return typeof candidate === 'string' ? candidate.trim() : undefined;
}

function normalizeGeneratedOptions(options: unknown): unknown {
  if (!Array.isArray(options)) return options;

  return options.map((option, index) => {
    const fallbackId = getFallbackOptionId(index);

    if (typeof option === 'string') {
      return { id: fallbackId, label: option.trim() };
    }

    if (!isObjectRecord(option)) return option;

    const id = getStringField(option, 'id') || fallbackId;
    const label =
      getStringField(option, 'label') ||
      getStringField(option, 'text') ||
      getStringField(option, 'value');

    return {
      ...option,
      id,
      label: label ?? option.label,
    };
  });
}

function getOptionIdFromOrdinal(
  rawOrdinal: number,
  options: GeneratedQuizQuestion['options']
): string | undefined {
  if (!Number.isInteger(rawOrdinal)) return undefined;

  const oneBasedIndex = rawOrdinal - 1;
  if (oneBasedIndex >= 0 && oneBasedIndex < options.length) {
    return options[oneBasedIndex]?.id;
  }

  if (rawOrdinal === 0) {
    return options[0]?.id;
  }

  return undefined;
}

function normalizeCorrectOptionId(
  correctOptionId: unknown,
  options: GeneratedQuizQuestion['options']
): unknown {
  if (typeof correctOptionId === 'number') {
    return getOptionIdFromOrdinal(correctOptionId, options) ?? correctOptionId;
  }

  if (typeof correctOptionId !== 'string') return correctOptionId;

  const trimmed = correctOptionId.trim();
  if (options.some((option) => option.id === trimmed)) return trimmed;

  const numeric = Number(trimmed);
  if (Number.isFinite(numeric)) {
    return getOptionIdFromOrdinal(numeric, options) ?? trimmed;
  }

  return trimmed;
}

function normalizeGeneratedQuestionPayload(payload: unknown): unknown {
  if (!isObjectRecord(payload) || !Array.isArray(payload.questions)) {
    return payload;
  }

  return {
    ...payload,
    questions: payload.questions.map((question) => {
      if (!isObjectRecord(question)) return question;

      const normalizedOptions = normalizeGeneratedOptions(question.options);
      const parsedOptions = z
        .array(generatedQuizOptionSchema)
        .safeParse(normalizedOptions);
      const optionsForCorrectAnswer = parsedOptions.success
        ? parsedOptions.data
        : [];

      return {
        ...question,
        correctOptionId: normalizeCorrectOptionId(
          question.correctOptionId,
          optionsForCorrectAnswer
        ),
        options: normalizedOptions,
      };
    }),
  };
}

export function parseGeneratedContent(
  content: unknown
): GeneratedQuizQuestion[] {
  if (typeof content !== 'string' || content.trim().length === 0) {
    throw new QuizGenerationInvalidOutputError(
      'Gemma returned an empty quiz generation response'
    );
  }

  let rawJson: unknown;
  try {
    rawJson = JSON.parse(stripJsonFence(content)) as unknown;
  } catch {
    throw new QuizGenerationInvalidOutputError();
  }
  const parsed = generatedQuizQuestionsSchema.safeParse(
    normalizeGeneratedQuestionPayload(rawJson)
  );
  if (!parsed.success) {
    throw new QuizGenerationInvalidOutputError();
  }

  return parsed.data.questions;
}
