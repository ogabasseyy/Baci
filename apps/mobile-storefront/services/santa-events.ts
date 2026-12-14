import { trackEvent } from './analytics-core';
import { storefrontMeasurement } from './storefront-measurement';

type SantaEvent =
  | 'santa_chat_opened'
  | 'santa_letter_opened'
  | 'santa_letter_draft_saved'
  | 'santa_letter_submitted'
  | 'santa_savings_enrolled';
function recordSanta(event: SantaEvent, surface: 'chat' | 'savings' = 'chat') {
  try {
    trackEvent(event, { surface }, { flush: true });
  } catch {
    // A completed save, submission or enrolment must stay successful offline.
  }
}
// Fence async completions against account switches while storage or the
// network was pending. Capture neither the letter nor the device selection.
function santaCompletion(
  event:
    | 'santa_letter_submitted'
    | 'santa_letter_draft_saved'
    | 'santa_savings_enrolled',
  surface: 'chat' | 'savings',
  expectedUser?: string
) {
  const atStart = storefrontMeasurement.account;
  return () => {
    if (
      atStart === storefrontMeasurement.account &&
      (surface === 'chat' || (expectedUser && expectedUser === atStart.id))
    )
      recordSanta(event, surface);
  };
}

export const santaEvents = { record: recordSanta, completion: santaCompletion };
