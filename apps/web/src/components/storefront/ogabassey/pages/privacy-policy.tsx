// Server Component (no 'use client'): this page is purely presentational — no hooks,
// state, or event handlers — so it renders on the server. That keeps the SafeHtml /
// sanitize-html sanitizer out of the route's client bundle (render-weight reduction)
// and lets the sanitized policy HTML paint in the SSR document instead of hydrating.
// Do not add 'use client' here without introducing real interactivity.

import { Cookie, Database, Eye, Lock, Share2, Shield } from 'lucide-react';
import type React from 'react';
import { SafeHtml } from '@/components/ui/safe-html';
import type { MerchantData } from '@/hooks/merchant/types';
import {
  LegalPolicyContact,
  LegalPolicyDocument,
  LegalPolicySection,
} from './legal-policy-document';
import { StorefrontChatPrivacyDisclosure } from './storefront-chat-privacy-disclosure';
import { StorefrontChatProviderLinks } from './storefront-chat-provider-links';

// Define props
interface PrivacyProps {
  merchant?: Partial<MerchantData>;
}

export const OgabasseyV2PrivacyPolicy: React.FC<PrivacyProps> = ({
  merchant,
}) => {
  const businessName = merchant?.business_name || 'Ogabassey Limited';
  const email = merchant?.email || 'support@ogabassey.com';
  const address = merchant?.business_address || 'Lagos, Nigeria';
  const customContent = merchant?.pages?.privacy;
  const isOgabassey = !merchant || merchant.slug === 'ogabassey';

  const sections = [
    {
      id: 'information-we-collect',
      title: 'Information We Collect',
      icon: Database,
      content: (
        <>
          <p className="mb-4">
            We collect information to provide better services to all our users.
            This includes:
          </p>
          <ul className="list-disc pl-5 space-y-2">
            <li>
              <strong>Personal Information:</strong> Name, email address, phone
              number, and shipping address provided during checkout or account
              creation.
            </li>
            <li>
              <strong>Payment Information:</strong> We do not store your credit
              card details. All transactions are processed securely through our
              payment partners.
            </li>
            <li>
              <strong>Usage Data:</strong> Information about how you use our
              website, such as products viewed, search queries, and device
              information.
            </li>
          </ul>
        </>
      ),
    },
    {
      id: 'how-we-use-your-information',
      title: 'How We Use Your Information',
      icon: Eye,
      content: (
        <>
          <p className="mb-4">
            We use the information we collect for the following purposes:
          </p>
          <ul className="list-disc pl-5 space-y-2">
            <li>
              To process and fulfill your orders, including sending emails to
              confirm your order status and shipment.
            </li>
            <li>
              To communicate with you about products, services, offers,
              promotions, and rewards.
            </li>
            <li>
              To improve our website functionality and user experience based on
              usage patterns.
            </li>
            <li>To detect and prevent fraud, abuse, and security incidents.</li>
          </ul>
        </>
      ),
    },
    {
      id: 'data-security',
      title: 'Data Security',
      icon: Lock,
      content: (
        <p>
          We implement a variety of security measures to maintain the safety of
          your personal information. Your personal data is contained behind
          secured networks and is only accessible by a limited number of persons
          who have special access rights to such systems.
        </p>
      ),
    },
    {
      id: 'sharing-your-information',
      title: 'Sharing Your Information',
      icon: Share2,
      content: isOgabassey ? (
        <p>
          We share only the information needed with our hosting and database
          providers, payment processors, delivery partners, and support providers
          to run the store and fulfil orders. When you use our ChatGPT app,
          OpenAI processes your conversation under its own privacy terms and
          sends us the tool inputs needed to answer your request. For
          storefront chat, we send your message text and recent conversation
          context to <StorefrontChatProviderLinks conjunction="or" /> to
          generate shopping and support replies under each provider&apos;s
          privacy terms. We do not sell your personal information. When
          semantic catalog search is enabled, we send product search text to
          Google Gemini to find matching items. We do not deliberately include
          account, order, or payment records in those requests.
        </p>
      ) : (
        <p>
          We do not sell, trade, or otherwise transfer to outside parties your
          Personally Identifiable Information unless we provide users with
          advance notice.
        </p>
      ),
    },
    {
      id: 'cookies',
      title: 'Cookies',
      icon: Cookie,
      content: (
        <p>
          Yes, we use cookies. Cookies are small files that a site or its
          service provider transfers to your computer&apos;s hard drive through
          your Web browser (if you allow) that enables the site&apos;s or
          service provider&apos;s systems to recognize your browser and capture
          and remember certain information.
        </p>
      ),
    },
    ...(isOgabassey
      ? [
          {
            id: 'retention',
            title: 'How Long We Keep Your Information',
            icon: Database,
            content: (
              <div className="space-y-3">
                <p>
                  We keep account and contact details while they are needed to
                  provide your account, fulfil orders, and handle support. When
                  that purpose ends, the NDP Act GAID 2025 generally limits
                  storage to six calendar months where no other legal period
                  applies. A legal obligation or claim may justify keeping
                  specific records longer. We are reviewing our retention
                  controls against these requirements; you can request deletion
                  using the contact details below.
                </p>
                <p>
                  Tax-relevant accounting and transaction records are kept for
                  at least six years after the year of assessment to which they
                  relate, as required by section 31(5) of the Nigeria Tax
                  Administration Act, 2025. We limit access to records kept for
                  legal purposes and delete or de-identify them when that basis
                  ends.
                </p>
                <p>
                  Catalog searches in our ChatGPT app do not create a saved
                  Ogabassey account search history. Our server processes the
                  tool request to return products; ChatGPT controls the
                  retention of your conversation under OpenAI&apos;s own policy.
                  Storefront chat prompts processed through OpenAI, Meta, or
                  DeepSeek APIs are retained only as governed by each
                  provider&apos;s API terms and are not kept in a saved account
                  search history. When semantic search is enabled, Google may
                  retain the search request for up to 55 days for abuse
                  monitoring under its Gemini API terms. Its Paid Tier terms say
                  these requests are not used to improve Google products.
                </p>
              </div>
            ),
          },
          {
            id: 'your-privacy-choices',
            title: 'Your Privacy Choices',
            icon: Eye,
            content: (
              <p>
                You can ask us to access, correct, or delete your personal
                information, or object to or restrict processing where the law
                allows. You can also withdraw consent for optional processing.
                Email us at{' '}
                <a href={`mailto:${email}`} className="underline">
                  {email}
                </a>{' '}
                from your registered address so we can verify your request. If
                you cannot use that address, email us and provide other
                information that can help us verify your identity. We may retain
                the minimum records required for tax, disputes, fraud
                prevention, or other legal obligations and will explain any
                limit that applies to your request.
              </p>
            ),
          },
        ]
      : []),
  ];

  const contact = {
    id: 'privacy-contact',
    title: 'Contact Us regarding Privacy',
  };
  const topics = [
    ...(customContent ? [] : sections),
    ...(isOgabassey
      ? [{ id: 'storefront-chat', title: 'Storefront chat' }]
      : []),
    contact,
  ];

  return (
    <LegalPolicyDocument
      title="Privacy Policy"
      subtitle="Protecting your data and trust."
      icon={Shield}
      topics={topics}
      intro={
        customContent ? undefined : (
          <>
            At <strong>{businessName}</strong>, one of our main priorities is
            the privacy of our visitors. This Privacy Policy document contains
            types of information that is collected and recorded by us and how we
            use it.
          </>
        )
      }
    >
      {customContent ? (
        <SafeHtml
          html={customContent}
          className="oga-legal-section oga-legal-custom prose max-w-none"
        />
      ) : (
        sections.map(({ id, title, icon, content }) => (
          <LegalPolicySection key={id} id={id} title={title} icon={icon}>
            {content}
          </LegalPolicySection>
        ))
      )}
      {isOgabassey && <StorefrontChatPrivacyDisclosure />}
      <LegalPolicyContact {...contact} email={email} address={address}>
        If you have any questions about this Privacy Policy, please contact us
        at:
      </LegalPolicyContact>
    </LegalPolicyDocument>
  );
};
