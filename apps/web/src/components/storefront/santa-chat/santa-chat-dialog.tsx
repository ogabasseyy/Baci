'use client';

import Image from 'next/image';
import { useState } from 'react';
import { TurnstileWidget } from '@/components/storefront/turnstile-widget';
import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import { useMerchantSafe } from '@/hooks/use-merchant-client';
import { getPublicTurnstileSiteKey } from '@/lib/turnstile-config';
import { santaCustomerEmail } from '@/schemas/santa-chat';
import { ChatInput } from './chat-input';
import { ChatMessage } from './chat-message';
import { SantaChatHeader } from './santa-chat-header';
import { stripSantaActions } from './types';
import { useSantaChat } from './use-santa-chat';
import { WelcomeScreen } from './welcome-screen';

async function subscribeSantaEmail(
  email: string,
  merchantId: string,
  turnstileToken: string
): Promise<boolean> {
  try {
    const response = await fetch('/api/newsletter/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        merchantId,
        source: 'santa',
        ...(turnstileToken ? { turnstileToken } : {}),
      }),
    });
    return response.ok;
  } catch (err) {
    console.error('[Santa Email] Newsletter subscribe failed:', err);
    return false;
  }
}

interface SantaChatDialogProps {
  onClose?: () => void;
  isFullPage?: boolean;
  storefrontSlug?: string;
}

/**
 * Main Santa Chat Dialog
 *
 * Uses manual fetch to the streaming API endpoint.
 * Can be used as a full-page experience or inside a modal/widget.
 */
export function SantaChatDialog({
  onClose,
  isFullPage = false,
  storefrontSlug,
}: SantaChatDialogProps) {
  const [emailInput, setEmailInput] = useState('');
  const [savedEmail, setSavedEmail] = useState<string | null>(null);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [savingEmail, setSavingEmail] = useState(false);
  const [emailPromptDismissed, setEmailPromptDismissed] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState('');
  const [turnstileResetNonce, setTurnstileResetNonce] = useState(0);
  const hasTurnstile = Boolean(getPublicTurnstileSiteKey());
  const merchantContext = useMerchantSafe();
  const targetMerchantId =
    merchantContext?.merchant?.id ??
    (!merchantContext && (!storefrontSlug || storefrontSlug === 'ogabassey')
      ? OGABASSEY_MERCHANT_ID
      : undefined);

  const {
    cartCount,
    cartNotification,
    error,
    handleSendMessage,
    handleStartChat,
    isLoading,
    merchantSlug,
    messages,
    messagesEndRef,
    showWelcome,
  } = useSantaChat(storefrontSlug, savedEmail);

  const handleSaveEmail = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const normalizedEmail = emailInput.trim().toLowerCase();
    if (!targetMerchantId) return;
    if (!santaCustomerEmail.safeParse(normalizedEmail).success) {
      setEmailError('Please enter a valid email address.');
      return;
    }

    setEmailError(null);
    setSavingEmail(true);
    const ok = await subscribeSantaEmail(
      normalizedEmail,
      targetMerchantId,
      turnstileToken
    );
    setSavingEmail(false);
    setTurnstileResetNonce((n) => n + 1);
    if (ok) {
      setSavedEmail(normalizedEmail);
    } else {
      setEmailError('Could not save your email. Please try again.');
    }
  };

  if (showWelcome) {
    return (
      <div
        className={`${isFullPage ? 'h-screen w-screen' : 'h-full w-full rounded-2xl overflow-hidden'}`}
      >
        <WelcomeScreen onStart={handleStartChat} />
      </div>
    );
  }

  const containerClasses = isFullPage
    ? 'flex flex-col h-dvh bg-gray-50'
    : 'flex flex-col h-full bg-gray-50 md:rounded-2xl overflow-hidden';

  return (
    <div className={containerClasses}>
      <SantaChatHeader
        onClose={onClose}
        merchantSlug={merchantSlug}
        cartCount={cartCount}
      />

      {/* Cart notification toast */}
      {cartNotification && (
        <div className="fixed top-20 left-1/2 -translate-x-1/2 z-50 animate-in fade-in slide-in-from-top-2 duration-300">
          <div className="bg-green-600 text-white px-4 py-2 rounded-lg shadow-lg flex items-center gap-2">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 20 20"
              fill="currentColor"
              className="size-5"
              aria-hidden="true"
            >
              <path
                fillRule="evenodd"
                d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.857-9.809a.75.75 0 00-1.214-.882l-3.483 4.79-1.88-1.88a.75.75 0 10-1.06 1.061l2.5 2.5a.75.75 0 001.137-.089l4-5.5z"
                clipRule="evenodd"
              />
            </svg>
            <span className="text-sm font-medium">{cartNotification}</span>
          </div>
        </div>
      )}

      {/* Messages area */}
      <main className="flex-1 overflow-y-auto p-4 md:px-6">
        <div className="max-w-3xl mx-auto">
          {messages.map((msg) => {
            // Strip ACTION commands from displayed content
            const displayContent = stripSantaActions(msg.content);
            return (
              <ChatMessage
                key={msg.id}
                message={{
                  role: msg.role,
                  content: displayContent,
                }}
              />
            );
          })}

          {/* Loading indicator */}
          {isLoading && (
            <div className="flex justify-start my-2">
              <div className="flex gap-2 items-center">
                <Image
                  src="/african-santa-head.svg"
                  alt="Santa"
                  width={40}
                  height={40}
                  sizes="40px"
                  className="scale-[1.47] object-contain"
                />
                <div
                  className="bg-red-100 p-3 rounded-t-xl rounded-br-xl shadow-md flex items-center"
                  style={{ minWidth: '4rem', height: '2.75rem' }}
                >
                  <div className="flex gap-2 items-center justify-center w-full text-2xl">
                    <span className="animate-pulse">✨</span>
                    <span className="animate-pulse delay-100">✨</span>
                    <span className="animate-pulse delay-200">✨</span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Error message */}
          {error && (
            <div className="text-center text-red-500 my-4">{error}</div>
          )}

          <div ref={messagesEndRef} />
        </div>
      </main>

      {/* Optional Santa deal & holiday updates email capture */}
      {!emailPromptDismissed && (
        <div className="border-t bg-red-50/80 px-3 py-2 text-xs text-gray-800">
          <div className="max-w-3xl mx-auto flex flex-wrap items-center justify-between gap-2">
            {savedEmail ? (
              <p className="text-green-800 font-medium">
                Santa will keep your deal handy at {savedEmail}
              </p>
            ) : (
              <form
                onSubmit={(event) => void handleSaveEmail(event)}
                className="flex flex-1 flex-wrap items-center gap-2"
              >
                <label
                  htmlFor="santa-capture-email"
                  className="font-medium text-red-900"
                >
                  Get your Santa deal &amp; holiday updates by email
                </label>
                <div className="flex items-center gap-1.5 flex-1 min-w-[200px] max-w-sm">
                  <input
                    id="santa-capture-email"
                    type="email"
                    placeholder="you@example.com"
                    value={emailInput}
                    onChange={(event) => setEmailInput(event.target.value)}
                    disabled={savingEmail}
                    className="w-full rounded-md border border-red-200 bg-white px-2.5 py-1 text-xs text-gray-900 focus:outline-none focus:ring-1 focus:ring-red-500"
                  />
                  <button
                    type="submit"
                    disabled={
                      savingEmail ||
                      !targetMerchantId ||
                      (hasTurnstile && !turnstileToken)
                    }
                    className="rounded-md bg-red-600 px-3 py-1 font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                  >
                    Save
                  </button>
                </div>
                <TurnstileWidget
                  action="newsletter_subscribe"
                  onTokenChange={setTurnstileToken}
                  resetNonce={turnstileResetNonce}
                  size="compact"
                />
                {emailError && (
                  <span role="alert" className="text-red-700">
                    {emailError}
                  </span>
                )}
              </form>
            )}
            <button
              type="button"
              onClick={() => setEmailPromptDismissed(true)}
              aria-label="Dismiss email prompt"
              className="ml-auto rounded px-1.5 py-0.5 text-gray-500 hover:bg-red-100 hover:text-gray-800"
            >
              ×
            </button>
          </div>
        </div>
      )}

      {/* Input area */}
      <footer className="bg-white p-2 md:p-4 border-t sticky bottom-0">
        <div className="max-w-3xl mx-auto">
          <ChatInput onSendMessage={handleSendMessage} isLoading={isLoading} />
        </div>
      </footer>
    </div>
  );
}
