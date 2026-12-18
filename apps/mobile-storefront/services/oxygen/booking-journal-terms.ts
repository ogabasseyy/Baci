import type { OxygenRuntimeAction } from '@baci/shared/oxygen';

/** Recovery persists plan terms; the confirmed home address is request-only. */
export function bookingJournalTerms(command: OxygenRuntimeAction) {
  if (command.action !== 'book') return {};
  return {
    terms: {
      equityPercentage: command.equityPercentage,
      tenure: command.tenure,
    },
  };
}
