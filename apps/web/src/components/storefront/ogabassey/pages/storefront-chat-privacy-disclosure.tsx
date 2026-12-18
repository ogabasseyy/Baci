import type React from 'react';
import { LegalPolicySection } from './legal-policy-document';
import { StorefrontChatProviderLinks } from './storefront-chat-provider-links';

/** Storefront chat disclosure block for the Ogabassey privacy policy page. */
export const StorefrontChatPrivacyDisclosure: React.FC = () => (
  <LegalPolicySection id="storefront-chat" title="Storefront chat">
    <p>
      Storefront chat messages may be sent to OpenAI, Meta, or DeepSeek to
      generate responses.
    </p>
    <p className="mt-3">
      We send only your message text and recent conversation context (never
      intentionally account, order, or payment records) under the{' '}
      <StorefrontChatProviderLinks conjunction="and" /> privacy policies.
    </p>
  </LegalPolicySection>
);
