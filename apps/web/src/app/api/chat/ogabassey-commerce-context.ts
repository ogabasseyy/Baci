import {
  classifyOgabasseyChatTurn,
  type OgabasseyChatTurn,
} from './classify-ogabassey-chat-turn';
import { isIndependentTopic } from './is-ogabassey-independent-topic';

const COURTESY =
  /^(?:hi|hello|hey|thanks|thank\s+you|how\s+are\s+you)[\s.!?]*$/i;
const AFFIRMATIVE = /^(?:yes(?:\s+please)?|yeah|yep|sure|okay|ok)[\s.!?]*$/i;
const ANOTHER_JOKE =
  /(?:^|[.!?]\s+)(?:would\s+you\s+like|do\s+you\s+want)\s+another\s+joke[\s.!?]*$/i;

export function resolveOgabasseyCommerceContext(
  messages: OgabasseyChatTurn[]
): {
  guarded: boolean;
  isolateHistory: boolean;
  needsClarification: boolean;
  promptOverride: string | null;
  explicitPersonal: boolean;
} {
  const conversation = messages.filter((message) => message.role !== 'system');
  const last = conversation.at(-1);
  const prior = conversation.slice(0, -1);
  const classified = prior.map(classifyOgabasseyChatTurn);
  const isolateHistory = classified.some(
    (turn) => turn.isolatesShoppingHistory
  );
  const lastRisk = classified.findLastIndex((turn) => turn.sensitiveContext);
  const lastTopic = prior.findLastIndex(
    (message) => message.role === 'user' && isIndependentTopic(message.content)
  );
  const previous = prior.at(-1);
  const topic = prior[lastTopic];
  const continueJoke =
    isolateHistory &&
    last?.role === 'user' &&
    AFFIRMATIVE.test(last.content.trim()) &&
    previous?.role === 'assistant' &&
    ANOTHER_JOKE.test(previous.content.trim()) &&
    lastTopic > lastRisk &&
    topic?.role === 'user' &&
    /\b(?:a|another)\s+joke\b/i.test(topic.content);
  const current = last ? classifyOgabasseyChatTurn(last) : undefined;
  const {
    currentCommerce,
    currentPersonal,
    explicitPersonal = false,
  } = current ?? {};
  const independent =
    last?.role === 'user' &&
    (isIndependentTopic(last.content) || COURTESY.test(last.content.trim()));
  const guarded = Boolean(
    currentCommerce ||
      currentPersonal ||
      ((lastRisk >= 0 || isolateHistory) && !independent && !continueJoke)
  );
  return {
    guarded,
    isolateHistory,
    needsClarification: guarded && !currentCommerce,
    promptOverride: continueJoke ? 'Tell me another joke.' : null,
    explicitPersonal,
  };
}
