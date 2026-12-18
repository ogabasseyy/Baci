import {
  classifyOgabasseyChatTurn,
  type OgabasseyChatTurn,
} from '@/app/api/chat/classify-ogabassey-chat-turn';

// Several consecutive replies can all belong to one private prompt. Check
// before trimming the conversation or treating the last reply as a new turn.
export function pendingContact(history: readonly OgabasseyChatTurn[]) {
  const assistant = history.findLast((turn) => turn.role === 'assistant');
  return !!assistant && classifyOgabasseyChatTurn(assistant).collectsContact;
}
