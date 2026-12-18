import {
  applySpecPatch,
  autoFixSpec,
  isNonEmptySpec,
  type JsonPatch,
  SPEC_DATA_PART_TYPE,
  type Spec,
  type SpecDataPart,
} from '@json-render/core';

interface SpecPartLike {
  type: string;
  data?: unknown;
}

function isSpecDataPart(value: unknown): value is SpecDataPart {
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  if (record.type === 'patch') {
    return typeof record.patch === 'object' && record.patch !== null;
  }
  if (record.type === 'flat') {
    return typeof record.spec === 'object' && record.spec !== null;
  }
  return false;
}

/**
 * Reconstructs a live `@json-render/react-native` `Spec` from AI SDK v6
 * `UIMessage.parts` containing `data-spec` parts emitted by `pipeJsonRender`.
 * Safely tolerates partial/in-flight streams and applies `autoFixSpec`.
 */
export function buildSpecFromMessageParts(
  parts: readonly SpecPartLike[]
): Spec | null {
  let spec: Spec = { root: '', elements: {} };
  let sawSpecPart = false;

  for (const part of parts) {
    if (part.type !== SPEC_DATA_PART_TYPE || !isSpecDataPart(part.data)) {
      continue;
    }
    sawSpecPart = true;
    if (part.data.type === 'flat') {
      spec = {
        root: part.data.spec.root,
        elements: { ...part.data.spec.elements },
        ...(part.data.spec.state ? { state: { ...part.data.spec.state } } : {}),
      };
    } else if (part.data.type === 'patch') {
      try {
        spec = applySpecPatch(spec, part.data.patch as JsonPatch);
      } catch {
        // Ignore malformed/incomplete intermediate patches while streaming.
      }
    }
  }

  if (!sawSpecPart) {
    return null;
  }

  const fixed = autoFixSpec(spec).spec;
  return isNonEmptySpec(fixed) ? fixed : null;
}

export { SPEC_DATA_PART_TYPE };
