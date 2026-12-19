// Server Component (no 'use client'): this page is purely presentational — no hooks,
// state, or event handlers — so it renders on the server. That keeps the SafeHtml /
// sanitize-html sanitizer out of the route's client bundle (render-weight reduction)
// and lets the sanitized policy HTML paint in the SSR document instead of hydrating.
// Do not add 'use client' here without introducing real interactivity.

import {
  AlertTriangle,
  CheckCircle2,
  FileText,
  Gavel,
  Scale,
  ShieldAlert,
} from 'lucide-react';
import type React from 'react';
import { SafeHtml } from '@/components/ui/safe-html';
import type { MerchantData } from '@/hooks/merchant/types';
import {
  LegalPolicyContact,
  LegalPolicyDocument,
  LegalPolicySection,
} from './legal-policy-document';

// Define props
interface LegalProps {
  merchant?: Partial<MerchantData>;
}

export const OgabasseyV2LegalDispute: React.FC<LegalProps> = ({ merchant }) => {
  const businessName = merchant?.business_name || 'Ogabassey Limited';
  const email = merchant?.email || 'support@ogabassey.com';
  const address =
    merchant?.business_address || '2 Olaide Tomori St, Ikeja, Lagos, Nigeria';
  const customContent = merchant?.pages?.terms;

  const sections = [
    {
      id: 'terms-of-service',
      title: 'Terms of Service',
      icon: FileText,
      content: (
        <div className="space-y-4">
          <p>
            By accessing and using the {businessName} website and services, you
            agree to comply with and be bound by these terms. If you do not
            agree to these terms, please do not use our services.
          </p>
          <ul className="list-disc pl-5 space-y-2">
            <li>
              <strong>Account Responsibility:</strong> You are responsible for
              maintaining the confidentiality of your account and password.
            </li>
            <li>
              <strong>Product Accuracy:</strong> We strive for accuracy, but we
              do not warrant that product descriptions or prices are error-free.
              In the event of a pricing error, we reserve the right to cancel
              orders.
            </li>
            <li>
              <strong>&quot;UK Used&quot; Definition:</strong> Devices labeled
              as &quot;UK Used&quot; are pre-owned. While we ensure high
              quality, they may have minor cosmetic signs of use unless stated
              otherwise.
            </li>
          </ul>
        </div>
      ),
    },
    {
      id: 'dispute-resolution',
      title: 'Dispute Resolution Policy',
      icon: Scale,
      content: (
        <div className="space-y-4">
          <p>
            We believe in resolving issues quickly and fairly. In the event of a
            dispute, the following process applies:
          </p>
          <ol className="list-decimal pl-5 space-y-3">
            <li>
              <strong>Step 1: Contact Support.</strong> Most issues can be
              resolved by our customer care team. Please email{' '}
              <a href={`mailto:${email}`} className="text-red-600 font-bold">
                {email}
              </a>{' '}
              with your Order ID and details of the complaint.
            </li>
            <li>
              <strong>Step 2: Internal Escalation.</strong> If support cannot
              resolve the issue within 48 hours, it will be escalated to a
              Management Supervisor for review.
            </li>
            <li>
              <strong>Step 3: Mediation.</strong> If a resolution is not reached
              amicably, both parties agree to seek mediation through the Lagos
              Multi-Door Courthouse (LMDC) before pursuing litigation.
            </li>
          </ol>
        </div>
      ),
    },
    {
      id: 'limitation-of-liability',
      title: 'Limitation of Liability',
      icon: ShieldAlert,
      content: (
        <p>
          {businessName} shall not be liable for any indirect, incidental,
          special, consequential, or punitive damages, including without
          limitation, loss of profits, data, use, goodwill, or other intangible
          losses, resulting from your access to or use of or inability to access
          or use the services. Our total liability for any claim arising out of
          or relating to these terms or our services shall not exceed the amount
          paid by you for the product or service giving rise to the claim.
        </p>
      ),
    },
    {
      id: 'governing-law',
      title: 'Governing Law',
      icon: Gavel,
      content: (
        <p>
          These Terms shall be governed and construed in accordance with the
          laws of the Federal Republic of Nigeria, without regard to its
          conflict of law provisions. Any legal action or proceeding arising
          under these Terms will be brought exclusively in the federal or state
          courts located in Lagos, Nigeria.
        </p>
      ),
    },
  ];

  const returnsNote = {
    id: 'returns-note',
    title: 'Important Note on Returns',
  };
  const contact = { id: 'legal-contact', title: 'Legal Contact' };
  const shareEarn = merchant?.slug === 'ogabassey'
    ? { id: 'share-earn', title: 'Share & Earn gifts and commissions' }
    : undefined;
  const topics = [
    ...(customContent ? [] : sections),
    ...(shareEarn ? [shareEarn] : []),
    returnsNote, contact,
  ];

  return (
    <LegalPolicyDocument
      title="Legal & Dispute Resolution"
      subtitle="Transparency, Fairness, and Trust."
      icon={Scale}
      topics={topics}
      intro={
        customContent ? undefined : (
          <>
            At {businessName}, we value our relationship with our customers. We
            have established these legal guidelines to ensure clarity and
            protection for both parties.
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
      {shareEarn && (
        <LegalPolicySection {...shareEarn} icon={FileText}>
          <p>
            Apply one personal code at checkout. Ogabassey selects one
            complimentary accessory per eligible order based on the device and
            availability. Gifts have no cash alternative. Codes cannot be
            combined with other promotions. Self-referrals and fraudulent orders
            are ineligible.
          </p>
          <p>
            Share your code with a commission disclosure. Commission rates and minimum profit vary by product. We apply the rate in effect at checkout to the qualifying unit’s margin after product, accessory and direct costs.
            You can request payment from ₦5,000 after 14 days from confirmed
            delivery. Open returns pause payment. Cancellations and refunds
            reduce or reverse commissions.
          </p>
          <p>
            Please include the gift when returning the qualifying device.
            Contact support if it is missing. Requests for refunds relate to the
            original payment. Your statutory rights remain unchanged.
          </p>
        </LegalPolicySection>
      )}
      <LegalPolicySection
        {...returnsNote}
        icon={AlertTriangle}
        tone="highlight"
      >
        <p className="mb-4">
          Please note that our <strong>14-Day Return Policy</strong> applies
          strictly to devices with technical defects that were not disclosed at
          the time of purchase. Physical damage, liquid damage, or modification
          of the device software by the user voids all warranties and return
          rights.
        </p>
        <div className="flex items-center gap-2 font-bold">
          <CheckCircle2 size={16} aria-hidden="true" /> All serial numbers are
          recorded to prevent fraud.
        </div>
      </LegalPolicySection>
      <LegalPolicyContact {...contact} email={email} address={address}>
        For official legal notices or service of process, please contact us at:
      </LegalPolicyContact>
    </LegalPolicyDocument>
  );
};
