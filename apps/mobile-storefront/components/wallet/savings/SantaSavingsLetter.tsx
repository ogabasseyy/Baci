import type { FlashListRef } from '@shopify/flash-list';
import { useRef, useState } from 'react';
import {
  Keyboard,
  Pressable,
  StyleSheet,
  Text,
  type TextInputInstance,
} from 'react-native';
import { ChatModal } from '@/components/chat/ChatModal';
import type { ChatMessage } from '@/components/chat/types';
import { SANTA_SAVINGS_PALETTE } from '@/constants/santa-savings-palette';
import { formatNgnCurrency } from '@/lib/format-ngn-currency';
import { submitSantaLetter } from '@/lib/submit-santa-letter';
import type { SantaSavingsPlan } from '@/schemas/santa-savings';
import { santaEvents } from '@/services/santa-events';

const SANTA_LETTER_MAX_LENGTH = 1500;
const SANTA_GOOD_DEED_MAX_LENGTH = 1000;
// Mirrors the tag forms in the letter RPC, which validates with the database locale.
const LETTER_MARKUP_PATTERN =
  /<\s*\/?\p{L}[\p{L}\p{N}_:-]*(?:\s[^>]*)?\/?>|<!(?:--|\p{L}[^>]*>)|<\?[^>]*\?>/u;

type Identity = Parameters<typeof submitSantaLetter>[0];

function isValidPlainText(text: string, maxLength: number) {
  // Count Unicode code points to match PostgreSQL char_length.
  return (
    Array.from(text).length <= maxLength && !LETTER_MARKUP_PATTERN.test(text)
  );
}

export function SantaSavingsLetter({
  identity,
  onClose,
  onRefresh,
  plan,
}: {
  identity: Identity;
  onClose: () => void;
  onRefresh: () => Promise<boolean>;
  plan: SantaSavingsPlan;
}) {
  const flatListRef = useRef<FlashListRef<ChatMessage>>(null);
  const inputRef = useRef<TextInputInstance>(null);
  const sequence = useRef(0);
  const pending = useRef(false);
  const submitComplete = useRef(false);
  const retryBlocked = useRef(false);
  const [submitted, setSubmitted] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [refreshRequired, setRefreshRequired] = useState(false);
  const [letter, setLetter] = useState('');
  const [goodDeedRejected, setGoodDeedRejected] = useState(false);
  const [input, setInput] = useState(() => {
    const draft = `Dear Santa, I’ve saved toward the ${plan.device}. Would you consider my wish?`;
    return isValidPlainText(draft, SANTA_LETTER_MAX_LENGTH)
      ? draft
      : 'Dear Santa, I’ve saved toward my chosen device. Would you consider my wish?';
  });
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

  const askForGoodDeed = (draft: string) => {
    setLetter(draft);
    addMessage('user', draft);
    addMessage(
      'model',
      'Tell me one good thing you did this year. I’ll share it with the team reviewing your letter.'
    );
    setInput('');
  };

  const restoreLetterDraft = () => {
    setInput(letter);
    setLetter('');
    setGoodDeedRejected(false);
    setMessages((previous) => previous.slice(0, 1));
  };

  const editLetter = () => {
    restoreLetterDraft();
    if (goodDeedRejected) {
      addMessage(
        'model',
        'I couldn’t accept your last good deed. Finish editing your letter first. If I ask for a good deed again, share another example.'
      );
    }
  };

  // The campaign RPC computes canWrite from the settled balance and plan status.
  const canSend = plan.canWrite && !plan.decision;
  const accessoryLabel = refreshRequired
    ? 'Check savings status'
    : letter && canSend
      ? 'Edit letter'
      : null;

  async function refreshCampaign() {
    try {
      return await onRefresh();
    } catch {
      return null;
    }
  }

  async function refreshEligibility() {
    retryBlocked.current = true;
    const eligible = await refreshCampaign();
    retryBlocked.current = eligible !== true;
    setRefreshRequired(retryBlocked.current);
    if (eligible === null) {
      addMessage(
        'model',
        'I couldn’t refresh your savings status. Check it before sending again.'
      );
    }
  }

  async function checkSavingsStatus() {
    if (pending.current || submitComplete.current) return;
    pending.current = true;
    setIsLoading(true);
    try {
      await refreshEligibility();
    } finally {
      pending.current = false;
      setIsLoading(false);
    }
  }

  async function send(text: string) {
    const message = text.trim();
    if (
      pending.current ||
      submitComplete.current ||
      retryBlocked.current ||
      !canSend ||
      !message
    )
      return;
    const maxLength = letter
      ? SANTA_GOOD_DEED_MAX_LENGTH
      : SANTA_LETTER_MAX_LENGTH;
    if (!isValidPlainText(message, maxLength)) {
      addMessage(
        'model',
        letter
          ? 'Use plain text and keep your good deed to 1,000 characters.'
          : 'Use plain text and keep your letter to 1,500 characters.'
      );
      return;
    }
    if (!letter && plan.requiresGoodDeed) {
      askForGoodDeed(message);
      return;
    }
    pending.current = true;
    setIsLoading(true);
    try {
      const submittedLetter = santaEvents.completion(
        'santa_letter_submitted',
        'savings',
        identity.userId
      );
      const result = await submitSantaLetter(identity, {
        letter: letter || message,
        ...(letter ? { goodDeed: message } : {}),
      });
      if (!result.alreadySubmitted) submittedLetter();
      submitComplete.current = true;
      setSubmitted(true);
      Keyboard.dismiss();
      if (result.alreadySubmitted) {
        addMessage(
          'model',
          'You already sent this letter. Here’s the saved decision.'
        );
      } else {
        addMessage('user', message);
      }
      const verified = formatNgnCurrency(result.verifiedAmount);
      addMessage(
        'model',
        result.decision === 'approved'
          ? `I verified ${verified} in your savings plan. Your letter was approved! The Ogabassey team will follow up.`
          : `I verified ${verified} in your savings plan. I’ve sent your letter to the Ogabassey team for review.`
      );
      setInput('');
      void refreshCampaign();
    } catch (error) {
      const code =
        error instanceof Error && 'code' in error ? error.code : null;
      if (code === 'SANTA_GOOD_DEED_REQUIRED') {
        if (letter) {
          setGoodDeedRejected(true);
          addMessage('model', 'Revise your good deed, then send it again.');
        } else {
          askForGoodDeed(message);
        }
        await refreshEligibility();
      } else if (code === 'SANTA_INVALID_LETTER') {
        addMessage(
          'model',
          'Use plain text and keep your letter to 1,500 characters and your good deed to 1,000 characters.'
        );
        await refreshEligibility();
      } else if (code === 'SANTA_TARGET_NOT_REACHED') {
        if (letter) restoreLetterDraft();
        addMessage(
          'model',
          'Your savings changed. Reach your challenge target before sending your letter.'
        );
        await refreshEligibility();
      } else if (code === 'SANTA_CAMPAIGN_CLOSED') {
        addMessage('model', 'The Santa Savings Challenge has closed.');
        await refreshEligibility();
      } else if (code === 'SANTA_LETTER_ALREADY_SUBMITTED') {
        submitComplete.current = true;
        setSubmitted(true);
        addMessage(
          'model',
          'You already submitted a letter. Close this chat to see its decision.'
        );
        void refreshCampaign();
      } else {
        addMessage('model', 'I couldn’t send your letter. Try again.');
      }
    } finally {
      pending.current = false;
      setIsLoading(false);
    }
  }

  // The Santa campaign credits Ekaette in the letter header.
  return (
    <ChatModal
      visible
      santaMode
      letterMode
      composerDisabled={submitted || refreshRequired || !canSend}
      composerAccessory={
        accessoryLabel && !submitted && !plan.decision ? (
          <>
            {refreshRequired ? (
              <Text accessibilityLiveRegion="polite" style={styles.refreshNote}>
                Sending is paused until we verify your savings status.
              </Text>
            ) : null}
            {!isLoading ? (
              <Pressable
                accessibilityRole="button"
                onPress={
                  refreshRequired ? () => void checkSavingsStatus() : editLetter
                }
                style={styles.editLetter}
              >
                <Text style={styles.editLabel}>{accessoryLabel}</Text>
              </Pressable>
            ) : null}
          </>
        ) : null
      }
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

const styles = StyleSheet.create({
  editLetter: { alignSelf: 'flex-start', paddingVertical: 8 },
  editLabel: { color: SANTA_SAVINGS_PALETTE.background, fontWeight: '600' },
  refreshNote: { color: SANTA_SAVINGS_PALETTE.background, fontSize: 13 },
});
