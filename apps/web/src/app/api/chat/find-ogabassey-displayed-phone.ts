import type { OgabasseyChatTurn } from './classify-ogabassey-chat-turn';
import { matchOgabasseyPhoneModels } from './match-ogabassey-phone-models';
import { readOgabasseyChatCardContext } from './read-ogabassey-chat-card-context';

function namedPhones(text: string): string[] {
  return [
    ...new Set(matchOgabasseyPhoneModels(text).map(({ model }) => model)),
  ];
}

export function findOgabasseyDisplayedPhone(
  messages: OgabasseyChatTurn[],
  position: number | undefined,
  isCourtesy: (text: string) => boolean
): { model: string; name: string } | 'multiple' | undefined {
  let context: ReturnType<typeof readOgabasseyChatCardContext> = null;
  for (let index = messages.length - 2; index >= 0; index--) {
    const message = messages[index];
    if (message.role === 'user' && isCourtesy(message.content)) continue;
    if (message.role !== 'assistant') return undefined;
    context = readOgabasseyChatCardContext(message.content);
    if (context) break;
    const shopperTurn = messages[index - 1];
    if (shopperTurn?.role !== 'user' || !isCourtesy(shopperTurn.content))
      return undefined;
  }
  if (!context) return undefined;
  const { cards } = context;
  const card =
    position === undefined
      ? (context.focus ?? (cards.length === 1 ? cards[0] : undefined))
      : cards.at(position);
  if (position === undefined && !card) return 'multiple';
  if (!card) return undefined;
  const name = card.name.slice(0, 200);
  const models = namedPhones(name);
  return models.length === 1 ? { model: models[0], name } : undefined;
}
