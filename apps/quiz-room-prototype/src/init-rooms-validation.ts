import type {
  QuizEventConfig,
  QuizEventStatus,
  QuizMode,
  QuizQuestionOption,
  QuizQuestionSlot,
  QuizQuestionVariant,
} from './contracts';
import {
  invalid,
  requireBoundedArray,
  requireInt,
  requireNonEmptyString,
} from './init-rooms-input';
import {
  MAX_ID_LENGTH,
  MAX_INIT_ROOMS,
  parseManifestSettlementConfig,
} from './init-rooms-manifest';
import { parseProvisionedRoomIds } from './parse-provisioned-room-ids';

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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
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
  return {
    id: requireNonEmptyString(raw.id, `${path}.id`),
    label: requireNonEmptyString(raw.label, `${path}.label`, MAX_LABEL_LENGTH),
  };
}

function parseVariant(
  raw: unknown,
  path: string,
  expectedSlotId: string
): QuizQuestionVariant {
  if (!isRecord(raw)) invalid(`${path} must be an object`);
  const options = requireBoundedArray(
    raw.options,
    `${path}.options`,
    MAX_OPTIONS_PER_VARIANT,
    'options'
  );
  if (typeof raw.active !== 'boolean')
    invalid(`${path}.active must be a boolean`);
  const slotId = requireNonEmptyString(raw.slotId, `${path}.slotId`);
  if (slotId !== expectedSlotId)
    invalid(`${path}.slotId must match parent slot.id`);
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
    prompt: requireNonEmptyString(
      raw.prompt,
      `${path}.prompt`,
      MAX_PROMPT_LENGTH
    ),
    options: options.map((opt, idx) =>
      parseOption(opt, `${path}.options[${idx}]`)
    ),
    answerKeyHash,
    active: raw.active,
  };
}

function parseSlot(raw: unknown, path: string): QuizQuestionSlot {
  if (!isRecord(raw)) invalid(`${path} must be an object`);
  if (typeof raw.active !== 'boolean')
    invalid(`${path}.active must be a boolean`);
  const variants = requireBoundedArray(
    raw.variants,
    `${path}.variants`,
    MAX_VARIANTS_PER_SLOT,
    'variants'
  );
  const id = requireNonEmptyString(raw.id, `${path}.id`);
  return {
    id,
    slotIndex: requireInt(raw.slotIndex, `${path}.slotIndex`, 0),
    active: raw.active,
    variants: variants.map((v, idx) =>
      parseVariant(v, `${path}.variants[${idx}]`, id)
    ),
  };
}

function parseEventConfig(raw: unknown): QuizEventConfig {
  if (!isRecord(raw)) invalid('config must be an object');
  if (!isQuizMode(raw.mode)) invalid('config.mode must be "test" or "live"');
  if (raw.contractVersion !== 2) invalid('config.contractVersion must be 2');
  const questionCount = requireInt(
    raw.questionCount,
    'config.questionCount',
    1
  );
  const startsAtMs = requireFiniteNumber(raw.startsAtMs, 'config.startsAtMs');
  const endsAtMs = requireFiniteNumber(raw.endsAtMs, 'config.endsAtMs');
  if (endsAtMs <= startsAtMs)
    invalid('config.endsAtMs must be greater than config.startsAtMs');
  if (!isQuizEventStatus(raw.status))
    invalid('config.status must be a valid quiz event status');
  const rawSlots = requireBoundedArray(
    raw.slots,
    'config.slots',
    MAX_SLOTS,
    'slots'
  );
  const slots = rawSlots.map((slot, idx) =>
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
  let timerMode: 'per_question' | 'total_time_only' | undefined;
  if (raw.timerMode !== undefined) {
    if (
      raw.timerMode !== 'per_question' &&
      raw.timerMode !== 'total_time_only'
    ) {
      invalid('config.timerMode must be per_question or total_time_only');
    }
    timerMode = raw.timerMode;
  }

  const parsed: QuizEventConfig = {
    ...parseManifestSettlementConfig(raw),
    eventId: requireNonEmptyString(
      raw.eventId,
      'config.eventId',
      MAX_ID_LENGTH
    ),
    merchantId: requireNonEmptyString(
      raw.merchantId,
      'config.merchantId',
      MAX_ID_LENGTH
    ),
    mode: raw.mode,
    contractVersion: 2,
    rulesVersion: requireNonEmptyString(
      raw.rulesVersion,
      'config.rulesVersion'
    ),
    questionCount,
    timePerQuestionSeconds: requireInt(
      raw.timePerQuestionSeconds,
      'config.timePerQuestionSeconds',
      1
    ),
    maxAttempts: requireInt(raw.maxAttempts, 'config.maxAttempts', 1),
    startsAtMs,
    endsAtMs,
    status: raw.status,
    slots,
    ...(retentionPeriodMs !== undefined ? { retentionPeriodMs } : {}),
    ...(scoreboardTickMs !== undefined ? { scoreboardTickMs } : {}),
    ...(flushTickMs !== undefined ? { flushTickMs } : {}),
    ...(timerMode !== undefined ? { timerMode } : {}),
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
  if (!isRecord(raw)) invalid('init-rooms payload must be an object');
  const rawRoomIds = requireBoundedArray(
    raw.roomIds,
    'roomIds',
    MAX_INIT_ROOMS,
    'strings'
  );
  const config = parseEventConfig(raw.config);
  return { roomIds: parseProvisionedRoomIds(rawRoomIds, config), config };
}
