import type { PostHogConfig } from 'posthog-js';

// Record replay only on checkout routes at 100% (WEIGHT-B P1, updated
// 2026-11-25): rrweb's input serializer (`maskAllInputs` masking every
// keystroke) was the single worst field INP contributor — a 1,096ms
// #document.oninput LoAF on forms and search-as-you-type. Keeping
// `disable_session_recording: true` on all non-checkout pages removes 100% of
// recorder overhead from storefront/blog/dashboard CWV while capturing every
// checkout session to diagnose drop-offs. posthog-js's
// `session_recording.sampleRate` (0..1) takes precedence over the project's
// remote sampling config — verified against @posthog/types
// `SessionRecordingOptions.sampleRate` in posthog-js@1.393.5.
const CHECKOUT_SESSION_RECORDING_SAMPLE_RATE = 1;

// Input and text masking do not cover hidden fields, chosen file names, inline
// images or other attributes. Mark anything else sensitive with
// `data-ph-block`; these selectors are the backstop for markup we do not own.
const REPLAY_BLOCK_SELECTOR = [
  'iframe',
  '[data-ph-block]',
  '[data-session-replay-block]',
  'input[type="hidden"]',
  'input[type="file"]',
  'img[src^="data:"]',
].join(', ');

type ReplayConfig = NonNullable<PostHogConfig['session_recording']>;

function stripQueryAndFragment(address: string): string {
  return address.split(/[?#]/, 1)[0] ?? '';
}

/**
 * Privacy settings for the checkout recording. Capture switches are set to
 * false here so PostHog project settings cannot turn them on.
 */
export function buildCheckoutReplayConfig(maskedText: string): ReplayConfig {
  return {
    maskAllInputs: true,
    maskTextFn: () => maskedText,
    maskTextSelector: 'body',
    blockSelector: REPLAY_BLOCK_SELECTOR,
    sampleRate: CHECKOUT_SESSION_RECORDING_SAMPLE_RATE,
    recordHeaders: false,
    recordBody: false,
    captureCanvas: { recordCanvas: false },
    // Also applied to the recorded page address. Both can carry order tracking
    // tokens and email addresses in their query strings.
    maskCapturedNetworkRequestFn: (request) => ({
      ...request,
      name: stripQueryAndFragment(request.name ?? ''),
    }),
  };
}
