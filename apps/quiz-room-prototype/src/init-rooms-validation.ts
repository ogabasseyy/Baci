import {
  type QuizEventConfig,
  type QuizEventStatus,
  type QuizMode,
  type QuizQuestionOption,
  type QuizQuestionSlot,
  type QuizQuestionVariant,
  QuizRoomError,
} from './contracts';

const MAX_INIT_ROOMS = 256;
const MAX_ID_LENGTH = 128;
const MAX_SLOTS = 200;
const MAX_VARIANTS_PER_SLOT = 50;
const MAX_OPTIONS_PER_VARIANT = 20;
const MAX_PROMPT_LENGTH = 2_000;
const MAX_LABEL_LENGTH = 500;
const MAX_CONFIG_BYTES = 1_000_000;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

const EVENT_STATUSES: readonly QuizEventStatus[] = [
  'draft',
  'scheduled',
  'active',
  'finalizing',
  'completed',
  'cancelled',
];

function isQuizMode(value: unknown): value is QuizMode {
  return value === 'test' || value === 'live';
}

function isQuizEventStatus(value: unknown): value is QuizEventStatus {
  return typeof value === 'string' && EVENT_STATUSES.some((s) => s === value);
}

function invalid(message: string): never {
  throw new QuizRoomError('QUIZ_INVALID_INPUT', message, 400);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireNonEmptyString(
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

function requireInt(value: unknown, field: string, min: 0 | 1): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min) {
    invalid(
      `${field} must be a ${min === 1 ? 'positive' : 'non-negative'} integer`
    );
  }
  return value;
}

function requireFiniteNumber(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    invalid(`${field} must be a finite number`);
  }
  return value;
}

function optionalPositiveFiniteNumber(
  value: unknown,
  field: string
): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    invalid(`${field} must be a positive finite number`);
  }
  return value;
}

function parseOption(raw: unknown, path: string): QuizQuestionOption {
  if (!isRecord(raw)) invalid(`${path} must be an object`);
  const label = requireNonEmptyString(raw.label, `${path}.label`);
  if (label.length > MAX_LABEL_LENGTH) {
    invalid(`${path}.label exceeds max length (${MAX_LABEL_LENGTH})`);
  }
  return {
    id: requireNonEmptyString(raw.id, `${path}.id`),
    label,
  };
}

function parseVariant(
  raw: unknown,
  path: string,
  expectedSlotId: string
): QuizQuestionVariant {
  if (!isRecord(raw)) invalid(`${path} must be an object`);
  if (
    !Array.isArray(raw.options) ||
    raw.options.length === 0 ||
    raw.options.length > MAX_OPTIONS_PER_VARIANT
  ) {
    invalid(
      `${path}.options must be an array of 1 to ${MAX_OPTIONS_PER_VARIANT} options`
    );
  }
  if (typeof raw.active !== 'boolean') {
    invalid(`${path}.active must be a boolean`);
  }
  const slotId = requireNonEmptyString(raw.slotId, `${path}.slotId`);
  if (slotId !== expectedSlotId) {
    invalid(`${path}.slotId must match parent slot.id`);
  }
  const prompt = requireNonEmptyString(raw.prompt, `${path}.prompt`);
  if (prompt.length > MAX_PROMPT_LENGTH) {
    invalid(`${path}.prompt exceeds max length (${MAX_PROMPT_LENGTH})`);
  }
  const answerKeyHash = requireNonEmptyString(
    raw.answerKeyHash,
    `${path}.answerKeyHash`
  );
  if (!SHA256_HEX_RE.test(answerKeyHash)) {
    invalid(
      `${path}.answerKeyHash must be a 64-character lowercase hex digest`
    );
  }
  return {
    id: requireNonEmptyString(raw.id, `${path}.id`),
    slotId,
    prompt,
    options: raw.options.map((opt, idx) =>
      parseOption(opt, `${path}.options[${idx}]`)
    ),
    answerKeyHash,
    active: raw.active,
  };
}

function parseSlot(raw: unknown, path: string): QuizQuestionSlot {
  if (!isRecord(raw)) invalid(`${path} must be an object`);
  if (typeof raw.active !== 'boolean') {
    invalid(`${path}.active must be a boolean`);
  }
  if (
    !Array.isArray(raw.variants) ||
    raw.variants.length === 0 ||
    raw.variants.length > MAX_VARIANTS_PER_SLOT
  ) {
    invalid(
      `${path}.variants must be an array of 1 to ${MAX_VARIANTS_PER_SLOT} variants`
    );
  }
  const id = requireNonEmptyString(raw.id, `${path}.id`);
  return {
    id,
    slotIndex: requireInt(raw.slotIndex, `${path}.slotIndex`, 0),
    active: raw.active,
    variants: raw.variants.map((variant, idx) =>
      parseVariant(variant, `${path}.variants[${idx}]`, id)
    ),
  };
}

function parseEventConfig(raw: unknown): QuizEventConfig {
  if (!isRecord(raw)) invalid('config must be an object');
  const eventId = requireNonEmptyString(
    raw.eventId,
    'config.eventId',
    MAX_ID_LENGTH
  );
  const merchantId = requireNonEmptyString(
    raw.merchantId,
    'config.merchantId',
    MAX_ID_LENGTH
  );
  if (!isQuizMode(raw.mode)) invalid('config.mode must be "test" or "live"');
  if (raw.contractVersion !== 2) invalid('config.contractVersion must be 2');
  const rulesVersion = requireNonEmptyString(
    raw.rulesVersion,
    'config.rulesVersion'
  );
  const questionCount = requireInt(
    raw.questionCount,
    'config.questionCount',
    1
  );
  const timePerQuestionSeconds = requireInt(
    raw.timePerQuestionSeconds,
    'config.timePerQuestionSeconds',
    1
  );
  const maxAttempts = requireInt(raw.maxAttempts, 'config.maxAttempts', 1);
  const startsAtMs = requireFiniteNumber(raw.startsAtMs, 'config.startsAtMs');
  const endsAtMs = requireFiniteNumber(raw.endsAtMs, 'config.endsAtMs');
  if (endsAtMs <= startsAtMs)
    invalid('config.endsAtMs must be greater than config.startsAtMs');
  if (!isQuizEventStatus(raw.status))
    invalid('config.status must be a valid quiz event status');
  if (
    !Array.isArray(raw.slots) ||
    raw.slots.length === 0 ||
    raw.slots.length > MAX_SLOTS
  ) {
    invalid(`config.slots must be an array of 1 to ${MAX_SLOTS} slots`);
  }
  const slots = raw.slots.map((slot, idx) =>
    parseSlot(slot, `config.slots[${idx}]`)
  );
  const activeSlots = [...slots]
    .filter((s) => s.active)
    .sort((a, b) => a.slotIndex - b.slotIndex)
    .slice(0, questionCount);
  if (activeSlots.length < questionCount) {
    invalid(
      'config.slots must contain at least config.questionCount active slots'
    );
  }
  for (const slot of activeSlots) {
    if (!slot.variants.some((v) => v.active)) {
      invalid(`active slot ${slot.id} must have at least one active variant`);
    }
  }
  const retentionPeriodMs = optionalPositiveFiniteNumber(
    raw.retentionPeriodMs,
    'config.retentionPeriodMs'
  );
  const scoreboardTickMs = optionalPositiveFiniteNumber(
    raw.scoreboardTickMs,
    'config.scoreboardTickMs'
  );
  const flushTickMs = optionalPositiveFiniteNumber(
    raw.flushTickMs,
    'config.flushTickMs'
  );

  const parsed: QuizEventConfig = {
    eventId,
    merchantId,
    mode: raw.mode,
    contractVersion: 2,
    rulesVersion,
    questionCount,
    timePerQuestionSeconds,
    maxAttempts,
    startsAtMs,
    endsAtMs,
    status: raw.status,
    slots,
    ...(retentionPeriodMs !== undefined ? { retentionPeriodMs } : {}),
    ...(scoreboardTickMs !== undefined ? { scoreboardTickMs } : {}),
    ...(flushTickMs !== undefined ? { flushTickMs } : {}),
  };
  if (
    new TextEncoder().encode(JSON.stringify(parsed)).byteLength >
    MAX_CONFIG_BYTES
  ) {
    invalid(`config exceeds max serialized size (${MAX_CONFIG_BYTES} bytes)`);
  }
  return parsed;
}

export interface ParsedInitRoomsPayload {
  roomIds: readonly string[];
  config: QuizEventConfig;
}

export function parseInitRoomsPayload(raw: unknown): ParsedInitRoomsPayload {
  if (!isRecord(raw)) {
    invalid('init-rooms payload must be an object');
  }
  if (
    !Array.isArray(raw.roomIds) ||
    raw.roomIds.length === 0 ||
    raw.roomIds.length > MAX_INIT_ROOMS
  ) {
    invalid(`roomIds must be an array of 1 to ${MAX_INIT_ROOMS} strings`);
  }
  const config = parseEventConfig(raw.config);
  const eventPrefix = `${config.eventId}:`;
  const seen = new Set<string>();
  const roomIds: string[] = [];
  for (let i = 0; i < raw.roomIds.length; i++) {
    const trimmed = requireNonEmptyString(
      raw.roomIds[i],
      `roomIds[${i}]`,
      MAX_ID_LENGTH
    );
    if (!trimmed.startsWith(eventPrefix)) {
      invalid(
        `roomIds[${i}] must be scoped to config.eventId (${config.eventId}:...)`
      );
    }
    if (!seen.has(trimmed)) {
      seen.add(trimmed);
      roomIds.push(trimmed);
    }
  }
  return { roomIds, config };
}
