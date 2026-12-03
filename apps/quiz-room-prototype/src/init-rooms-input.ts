import { QuizRoomError } from './contracts';

export function invalid(message: string): never {
  throw new QuizRoomError('QUIZ_INVALID_INPUT', message, 400);
}

export function requireNonEmptyString(
  value: unknown,
  field: string,
  maxLen?: number
): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    invalid(`${field} must be a non-empty string`);
  }
  const trimmed = value.trim();
  if (maxLen !== undefined && trimmed.length > maxLen) {
    invalid(`${field} exceeds max length (${maxLen})`);
  }
  return trimmed;
}

export function requireInt(value: unknown, field: string, min: 0 | 1): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min) {
    invalid(
      `${field} must be a ${min === 1 ? 'positive' : 'non-negative'} integer`
    );
  }
  return value;
}

export function requireBoundedArray(
  value: unknown,
  field: string,
  max: number,
  noun: string
): readonly unknown[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > max) {
    invalid(`${field} must be an array of 1 to ${max} ${noun}`);
  }
  return value;
}
