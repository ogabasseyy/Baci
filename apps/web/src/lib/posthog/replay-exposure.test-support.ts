import { buildPostHogClientConfig } from '@/lib/posthog/client-config';

/** Input types whose value the recorder masks under `maskAllInputs`. */
const MASKED_INPUT_TYPES = new Set([
  'color',
  'date',
  'datetime-local',
  'email',
  'month',
  'number',
  'password',
  'range',
  'search',
  'tel',
  'text',
  'time',
  'url',
  'week',
]);

/** The block list the app actually hands to the checkout recorder. */
export function replayBlockSelector(): string {
  const selector = buildPostHogClientConfig({}, 'phc_test', {
    sessionRecording: true,
  }).session_recording?.blockSelector;
  if (!selector) {
    throw new Error('checkout replay has no block selector');
  }
  return selector;
}

/** True when the element carries the replay block attribute itself or above. */
export function isMarkedReplayBlocked(element: Element | null): boolean {
  return element?.closest('[data-ph-block]') != null;
}

function masksValue(element: Element): boolean {
  if (
    element instanceof HTMLTextAreaElement ||
    element instanceof HTMLSelectElement
  ) {
    return true;
  }
  return (
    element instanceof HTMLInputElement && MASKED_INPUT_TYPES.has(element.type)
  );
}

/**
 * Lists where `secrets` would reach a recording unmasked, following the rules
 * the recorder was measured to apply: blocked subtrees are dropped, text and
 * the values of text-like fields are masked, every other attribute is copied.
 */
export function findReplayExposures(
  root: Element,
  secrets: readonly string[]
): string[] {
  const blocked = replayBlockSelector();
  const found: string[] = [];

  for (const element of [root, ...root.querySelectorAll('*')]) {
    if (element.closest(blocked)) {
      continue;
    }
    const values = new Map(
      Array.from(element.attributes, ({ name, value }) => [name, value])
    );
    // The recorder reads a field's live value, not only its attribute.
    if (element instanceof HTMLInputElement) {
      values.set('value', element.value);
    }
    for (const [name, value] of values) {
      if (name === 'value' && masksValue(element)) {
        continue;
      }
      if (
        secrets.some(
          (secret) =>
            value.includes(secret) || value.includes(encodeURIComponent(secret))
        )
      ) {
        found.push(`${element.tagName.toLowerCase()}[${name}]`);
      }
    }
  }

  return found;
}
