import type { FlashListRef } from '@shopify/flash-list';
import { useRef, useState } from 'react';
import { Keyboard, type TextInputInstance } from 'react-native';
import { ChatModal } from '@/components/chat/ChatModal';
import type { ChatMessage } from '@/components/chat/types';
import { formatNgnCurrency } from '@/lib/format-ngn-currency';
import { type SantaSavingsPlan, submitSantaLetter } from '@/lib/santa-savings';

type Identity = Parameters<typeof submitSantaLetter>[0];

export function SantaSavingsLetter({
  identity,
  onClose,
  onSubmitted,
  plan,
}: {
  identity: Identity;
  onClose: () => void;
  onSubmitted: () => void;
  plan: SantaSavingsPlan;
}) {
  const flatListRef = useRef<FlashListRef<ChatMessage>>(null);
  const inputRef = useRef<TextInputInstance>(null);
  const sequence = useRef(0);
  const pending = useRef(false);
  const submitComplete = useRef(false);
  const [submitted, setSubmitted] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [letter, setLetter] = useState('');
  const [input, setInput] = useState(
    `Dear Santa, I’ve saved toward the ${plan.device}. Would you consider my wish?`
  );
  const [messages, setMessages] = useState<ChatMessage[]>(() => [
    {
      id: 'santa-welcome',
      role: 'model',
      text: 'Ho ho ho! Tell me which device you are wishing for.',
      timestamp: new Date(),
    },
  ]);
  const scrollToBottom = () =>
    flatListRef.current?.scrollToEnd({ animated: true });
  const addMessage = (role: ChatMessage['role'], text: string) => {
    const id = String(sequence.current++);
    setMessages((previous) => [
      ...previous,
      { id, role, text, timestamp: new Date() },
    ]);
  };

  async function send(text: string) {
    if (pending.current || submitComplete.current || !text.trim()) return;
    if (!letter && plan.requiresGoodDeed) {
      setLetter(text.trim());
      addMessage('user', text.trim());
      addMessage(
        'model',
        'Tell me one good thing you did this year. I’ll share it with the team reviewing your letter.'
      );
      setInput('');
      return;
    }
    pending.current = true;
    setIsLoading(true);
    try {
      const result = await submitSantaLetter(identity, {
        letter: letter || text.trim(),
        ...(letter ? { goodDeed: text.trim() } : {}),
      });
      submitComplete.current = true;
      setSubmitted(true);
      Keyboard.dismiss();
      addMessage('user', text.trim());
      const verified = formatNgnCurrency(result.verifiedAmount);
      addMessage(
        'model',
        result.decision === 'approved'
          ? `I verified ${verified} in your savings plan. Your letter was approved! The Ogabassey team will follow up.`
          : `I verified ${verified} in your savings plan. I’ve sent your letter to the Ogabassey team for review.`
      );
      setInput('');
      onSubmitted();
    } catch (error) {
      addMessage(
        'model',
        error instanceof Error
          ? error.message
          : 'I couldn’t send your letter. Try again.'
      );
    } finally {
      pending.current = false;
      setIsLoading(false);
    }
  }

  return (
    <ChatModal
      visible
      santaMode
      letterMode
      composerDisabled={submitted}
      poweredByLabel="Powered by Ekaette"
      onClose={onClose}
      messages={messages}
      input={input}
      isLoading={isLoading}
      flatListRef={flatListRef}
      inputRef={inputRef}
      onSend={(text) => void send(text)}
      onChangeInput={setInput}
      onSuggestionPress={setInput}
      onScrollToBottom={scrollToBottom}
    />
  );
}
