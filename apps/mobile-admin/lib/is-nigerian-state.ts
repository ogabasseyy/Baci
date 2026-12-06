import { getLocationStateAliasCandidates, NIGERIAN_STATES } from '@baci/shared';

export function isNigerianState(state: unknown) {
  const normalized = typeof state === 'string' ? state.trim() : '';
  if (!normalized) return false;
  const aliases = getLocationStateAliasCandidates(normalized).map((value) =>
    value.toLowerCase()
  );
  return NIGERIAN_STATES.some(
    ({ code, name }) =>
      aliases.includes(code.toLowerCase()) ||
      aliases.includes(name.toLowerCase())
  );
}
