import type { OxygenProviderDiagnostic } from '@/schemas/oxygen-provider-diagnostic';

export function normalizedOxygenProviderMessage(
  diagnostic: Pick<OxygenProviderDiagnostic, 'providerMessage'>
): string | undefined {
  return diagnostic.providerMessage
    ?.trim()
    .replace(/\s+/g, ' ')
    .replace(/[.!?]+$/, '')
    .toLowerCase();
}
