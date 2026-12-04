'use client';

import { ArrowRight, ChevronDown, CreditCard, Mail, MapPin, Phone, RefreshCw, Search, Smartphone, Truck } from 'lucide-react';
import Link from 'next/link';
import { useId, useState } from 'react';
import { useMerchantSafe } from '@/hooks/use-merchant-client';
import { asRoute, joinRouteBasePath } from '@/lib/routes';
import { parseLegacyFAQ } from '@/types/faq';
import {
  applyApprovedPolicyFaqs,
  FALLBACK_HELP_FAQS,
  type FaqItem,
} from './approved-policy-faq';
import './help-support.css';

interface MerchantInfo {
  slug?: string;
  business_name?: string;
  email?: string;
  support_email?: string;
  support_phone?: string;
  phone?: string;
  address?: string;
  faq_items?: { question: string; answer: string }[];
  pages?: { faq?: string };
}

interface HelpProps {
  merchant?: MerchantInfo;
}

export function OgabasseyV2HelpSupport({ merchant }: HelpProps) {
  const [openQuestion, setOpenQuestion] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const faqId = useId();
  const basePath = useMerchantSafe()?.basePath ?? '';

  const businessName = merchant?.business_name || 'Ogabassey';
  const email =
    merchant?.support_email?.trim() ||
    merchant?.email?.trim() ||
    'support@ogabassey.com';
  const phone =
    merchant?.support_phone?.trim() ||
    merchant?.phone?.trim() ||
    '+234 814 697 8921';
  const configuredAddress = merchant?.address?.trim();
  const address = configuredAddress || 'Lagos, Nigeria';
  const directions = new URL('https://www.google.com/maps/search/');
  directions.searchParams.set('api', '1');
  directions.searchParams.set('query', `${businessName}, ${address}`);
  const query = searchQuery.trim().toLowerCase();
  const updateSearch = (value: string) => {
    setSearchQuery(value);
    setOpenQuestion(null);
  };

  // Get FAQs from structured items or legacy content
  let rawFaqs: FaqItem[] = [];

  if (merchant?.faq_items && merchant.faq_items.length > 0) {
    rawFaqs = merchant.faq_items;
  } else if (merchant?.pages?.faq) {
    rawFaqs = parseLegacyFAQ(merchant.pages.faq);
  } else {
    // Default FAQs if no content exists
    rawFaqs = FALLBACK_HELP_FAQS;
  }

  const displayFaqs = applyApprovedPolicyFaqs(rawFaqs, merchant?.slug);

  const filteredFaqs = displayFaqs.filter(
    (faq) =>
      faq.question.toLowerCase().includes(query) ||
      faq.answer.toLowerCase().includes(query)
  );
  const topics = [
    { icon: Truck, label: 'Track Order', href: '/track-order' },
    { icon: RefreshCw, label: 'Returns', href: '/returns' },
    { icon: Smartphone, label: 'Product Guide', href: '/blog' },
  ];

  return (
    <div className="ogabassey-support">
      <div className="support-wrap">
        <header className="support-intro">
          <h1>Help Center</h1>
          <p>Find answers to your questions or get in touch with our support team.</p>
        </header>

        <div className="support-columns">
          <section className="support-contact" aria-labelledby={`${faqId}-contact`}>
            <h2 id={`${faqId}-contact`}>Contact our team</h2>
            <p>Monday–Saturday, 9am–6pm</p>
            <div className="support-channels">
              <a href={`tel:${phone.replace(/\s/g, '')}`}>
                <Phone size={19} aria-hidden="true" />
                <span><strong>Call us</strong><span>{phone}</span></span>
              </a>
              <a href={`mailto:${email}`}>
                <Mail size={19} aria-hidden="true" />
                <span><strong>Email us</strong><span>{email}</span></span>
              </a>
            </div>
            <div className="support-location">
              <MapPin size={19} aria-hidden="true" />
              <div>
                <h3>Visit our Office</h3>
                <p>{address}</p>
                <a href={directions.href} target="_blank" rel="noopener noreferrer">
                  {configuredAddress ? 'Get Directions' : 'Find us on Google Maps'}
                  <ArrowRight aria-hidden="true" size={15} />
                </a>
              </div>
            </div>
          </section>

          <section className="support-faq" aria-labelledby={`${faqId}-heading`}>
            <h2 id={`${faqId}-heading`}>Frequently Asked Questions</h2>
            <label className="support-search">
              <Search size={19} aria-hidden="true" />
              <input
                type="search"
                value={searchQuery}
                onChange={(event) => updateSearch(event.target.value)}
                placeholder="Search help articles"
                aria-label="Search help articles"
              />
            </label>
            <nav className="support-topics" aria-label="Popular Topics">
              {topics.map(({ icon: Icon, label, href }) => (
                <Link href={asRoute(joinRouteBasePath(basePath, href))} key={label} prefetch={false}>
                  <Icon aria-hidden="true" size={16} /> {label}
                </Link>
              ))}
              <button type="button" aria-pressed={query === 'payment'} onClick={() => updateSearch(query === 'payment' ? '' : 'payment')}>
                <CreditCard aria-hidden="true" size={16} /> Payments
              </button>
            </nav>
            <div className="support-questions">
              {filteredFaqs.length === 0 && <p role="status">No matching questions found.</p>}
              {filteredFaqs.map((faq, index) => {
                const open = openQuestion === faq.question;
                const answerId = `${faqId}-answer-${index}`;
                return (
                  <div key={faq.question} className="support-question">
                    <h3>
                      <button type="button" aria-expanded={open} aria-controls={answerId} onClick={() => setOpenQuestion(open ? null : faq.question)}>
                        <span>{faq.question}</span>
                        <ChevronDown size={18} aria-hidden="true" />
                      </button>
                    </h3>
                    <p id={answerId} hidden={!open}>{open ? faq.answer : null}</p>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
