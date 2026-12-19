import { isStorefrontShoppingAcknowledgement } from './is-storefront-shopping-acknowledgement';

// An attested handover response can carry a newer checkpoint. Keep its
// decision independent of the transcript sent to an AI or a new staff case.
export function storefrontConversation<
  T extends {
    role: string;
    text: string;
    endsService?: boolean;
    supportOnly?: boolean;
    shoppingState?: string;
  },
>(
  history: readonly T[],
  failed: (turn: T) => boolean,
  hasCards: (turn: T) => boolean
) {
  const transcript: T[] = [];
  let previous: T | undefined;
  for (const turn of history) {
    // Catalogue lookup can fail after the server has accepted a choice.
    // Preserve its attested checkpoint while excluding the failure notice.
    if (turn.role === 'model' && turn.shoppingState) previous = turn;
    if (failed(turn)) continue;
    if (turn.role === 'model' && turn.endsService && !turn.supportOnly) {
      transcript.length = 0;
      previous = undefined;
      continue;
    }
    if (turn.supportOnly) continue;
    const before = transcript[transcript.length - 1];
    if (
      turn.role === 'model' &&
      (hasCards(turn) ||
        before?.role !== 'user' ||
        !isStorefrontShoppingAcknowledgement(before.text))
    )
      previous = turn;
    transcript.push(turn);
  }
  return { previous, transcript };
}
