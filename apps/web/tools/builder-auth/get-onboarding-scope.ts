import { builderPilotScopes } from './pilot-policy.ts';

export function getOnboardingScope(value: unknown) {
  const scopes = String(value ?? '')
    .split(' ')
    .filter(Boolean)
    .sort();
  if (
    scopes.length >= builderPilotScopes.length &&
    new Set(scopes).size === scopes.length &&
    builderPilotScopes.every((scope) => scopes.includes(scope)) &&
    scopes.every(
      (scope) =>
        builderPilotScopes.includes(scope) ||
        scope === 'openid' ||
        scope === 'offline_access'
    )
  )
    return scopes.join(' ');
  return undefined;
}
