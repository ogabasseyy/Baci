import '@/app/(storefront)/ogabassey/footer-stamp.css';
import { Mail, MapPin, Phone } from 'lucide-react';
import Link from 'next/link';
import type React from 'react';
import {
  OGABASSEY_BRAND_NAME,
  OGABASSEY_MERCHANT_ID,
  OGABASSEY_SUPPORT_EMAIL,
} from '@/config/ogabassey';
import type { MerchantData } from '@/hooks/merchant/types';
import type { CategoryNavItem } from '@/lib/cached-categories';
import { asRoute } from '@/lib/routes';
import { normalizeSocialUrl } from '@/lib/social';
import {
  buildMerchantTrustProfile,
  hasPublishableReturnsPolicy,
  hasPublishableShippingPolicy,
  hasPublishableWarrantyPolicy,
} from '@/lib/storefront-trust/build-merchant-trust-profile';
import type { SemanticFooterLink } from '../build-footer-category-links';
import { AccessFooterIntro } from '../redesign/access-footer-intro';
import { FooterAppPayments } from './FooterAppPayments';
import { FooterCategoryNav } from './footer-category-nav';
import {
  DEFAULT_OGABASSEY_SOCIAL_LINKS,
  MENU_LINKS,
  SOCIAL_ITEMS,
  SUPPORT_BASE_LINKS,
} from './footer-links-config';
import { GadgetPattern } from './GadgetPattern';
import { Logo } from './Logo';

// Monochrome at rest (clean on the dark footer); full contrast on hover
// so links pass WCAG 2.1 AA on the dark chrome surface.
const SOCIAL_LINK_CLASS =
  'inline-flex min-h-6 min-w-6 items-center justify-center text-current/65 hover:text-current transition-colors';
const FOOTER_TEXT_LINK_CLASS =
  'inline-flex min-h-6 min-w-6 items-center justify-center hover:text-current hover:underline underline-offset-4 transition-colors';

interface FooterProps {
  categoryLinks?: readonly SemanticFooterLink[];
  merchant?: MerchantData;
  navigationCategories?: readonly CategoryNavItem[] | null;
  storeSlug?: string;
}

type FooterLink = { label: string; href: ReturnType<typeof asRoute> };

function normalizeStoreSlug(storeSlug?: string): string {
  const normalized = storeSlug?.trim().replace(/^\/+|\/+$/g, '');
  return normalized ? `/${normalized}` : '';
}

function firstNonEmptyTrimmed(
  ...values: (string | null | undefined)[]
): string | undefined {
  return values
    .map((value) => value?.trim())
    .find((value): value is string => Boolean(value));
}

export const Footer: React.FC<FooterProps> = ({
  categoryLinks,
  merchant,
  navigationCategories,
  storeSlug,
}) => {
  const stamp = merchant?.id === OGABASSEY_MERCHANT_ID;
  const basePath = normalizeStoreSlug(storeSlug);
  const businessName =
    firstNonEmptyTrimmed(merchant?.business_name) ?? OGABASSEY_BRAND_NAME;
  const socialLinks: Record<string, string | undefined> =
    merchant?.social_media && Object.keys(merchant.social_media).length > 0
      ? merchant.social_media
      : DEFAULT_OGABASSEY_SOCIAL_LINKS;
  // Prefer the public support email (what merchants edit in store settings) over the
  // private account email, so admin edits surface and the account email isn't exposed.
  const contactEmail =
    firstNonEmptyTrimmed(merchant?.support_email, merchant?.email) ??
    OGABASSEY_SUPPORT_EMAIL;
  const contactPhone =
    firstNonEmptyTrimmed(merchant?.support_phone, merchant?.phone) ??
    '+234 814 697 8921';
  const contactAddress =
    firstNonEmptyTrimmed(merchant?.business_address) ??
    '2 Olaide Tomori St, Ikeja, Lagos';
  const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
    contactAddress
  )}`;
  const trustProfile = merchant
    ? buildMerchantTrustProfile(merchant, basePath || undefined)
    : null;
  const trustLinks: FooterLink[] = [
    trustProfile && hasPublishableReturnsPolicy(trustProfile)
      ? { label: 'Returns', href: asRoute(`${basePath}/returns`) }
      : null,
    trustProfile && hasPublishableShippingPolicy(trustProfile)
      ? { label: 'Shipping', href: asRoute(`${basePath}/shipping`) }
      : null,
    trustProfile && hasPublishableWarrantyPolicy(trustProfile)
      ? { label: 'Warranty', href: asRoute(`${basePath}/warranty`) }
      : null,
  ].filter((link): link is FooterLink => link !== null);

  return (
    <footer
      data-ogabassey-stamp={stamp || undefined}
      className="ogabassey-footer relative overflow-hidden border-store-border/40 border-t pt-10 pb-16 font-sans md:pb-10"
    >
      {stamp ? (
        <div className="oga-stamps">
          <AccessFooterIntro merchant={merchant} basePath={basePath} stamp />
        </div>
      ) : (
        <AccessFooterIntro merchant={merchant} basePath={basePath} />
      )}
      <h2 className="sr-only">{businessName} footer</h2>
      <GadgetPattern className="ogabassey-footer__pattern" opacity={stamp ? 0.045 : 0.1} />

      <div className={`${stamp ? 'oga-directory' : ''} relative z-10 px-4 md:px-6`}>
        <FooterCategoryNav
          merchantId={merchant?.id}
          basePath={basePath}
          categoryLinks={categoryLinks}
          footerLinkClassName={FOOTER_TEXT_LINK_CLASS}
          navigationCategories={navigationCategories}
        />

        <div className={`${stamp ? 'oga-columns' : ''} grid grid-cols-1 gap-8 md:grid-cols-2 lg:grid-cols-4 lg:gap-6`}>
          {/* Column 1: Brand Info (Compact) */}
          <div className="space-y-4">
            <Link
              href={asRoute(basePath || '/')}
              prefetch={false}
              className="inline-flex min-h-6 min-w-6 cursor-pointer select-none items-center"
            >
              <Logo className="h-8 w-auto" />
            </Link>
            <p className="max-w-xs text-current/65 text-xs leading-relaxed">
              {stamp
                ? 'Good Tech. Great Value.'
                : 'Making smartphones, laptops and gadgets more accessible. Learn, create and earn. Your way.'}
            </p>
            <div className={`${stamp ? 'oga-social' : ''} flex flex-wrap items-center gap-4`}>
              {SOCIAL_ITEMS.map(({ key, label, Icon }) => {
                const url = normalizeSocialUrl(socialLinks[key], key);
                if (!url) return null;
                return (
                  <a
                    key={key}
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={SOCIAL_LINK_CLASS}
                    aria-label={label}
                  >
                    <Icon size={20} />
                  </a>
                );
              })}
            </div>
          </div>

          {/* Column 2: Quick Links (Unified) */}
          <nav
            className="flex justify-between gap-12 md:justify-start"
            aria-label="Footer navigation"
          >
            <div>
              <h3 className="mb-4 font-bold text-current text-sm uppercase tracking-wider">
                Menu
              </h3>
              <ul className="space-y-2 text-current/65 text-xs">
                {MENU_LINKS.map(([label, path]) => (
                  <li key={path}>
                    <Link
                      href={asRoute(`${basePath}${path}`)}
                      prefetch={false}
                      className={FOOTER_TEXT_LINK_CLASS}
                    >
                      {label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h3 className="mb-4 font-bold text-current text-sm uppercase tracking-wider">
                Support
              </h3>
              <ul className="space-y-2 text-current/65 text-xs">
                {SUPPORT_BASE_LINKS.map(([label, path]) => (
                  <li key={path}>
                    <Link
                      href={asRoute(`${basePath}${path}`)}
                      prefetch={false}
                      className={FOOTER_TEXT_LINK_CLASS}
                    >
                      {label}
                    </Link>
                  </li>
                ))}
                {trustLinks.map((link) => (
                  <li key={link.label}>
                    <Link
                      href={link.href}
                      prefetch={false}
                      className={FOOTER_TEXT_LINK_CLASS}
                    >
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          </nav>

          {/* Column 3: Contact (Compact) */}
          <address className="not-italic">
            <h3 className="mb-4 font-bold text-current text-sm uppercase tracking-wider">
              Contact
            </h3>
            <ul className="space-y-3 text-current/65 text-xs">
              <li className="flex items-start gap-2">
                <MapPin className="shrink-0 text-store-primary" size={16} />
                <a
                  href={mapsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`Open ${contactAddress} in Google Maps`}
                  className="inline-block min-h-6 min-w-6 leading-6 transition-colors hover:text-current"
                >
                  {contactAddress}
                </a>
              </li>
              <li className="flex items-center gap-2">
                <Phone className="shrink-0 text-store-primary" size={16} />
                <a
                  href={`tel:${contactPhone.replace(/\s/g, '')}`}
                  className="inline-block min-h-6 min-w-6 leading-6 transition-colors hover:text-current"
                >
                  {contactPhone}
                </a>
              </li>
              <li className="flex items-center gap-2">
                <Mail className="shrink-0 text-store-primary" size={16} />
                <a
                  href={`mailto:${contactEmail}`}
                  className="inline-block min-h-6 min-w-6 leading-6 transition-colors hover:text-current"
                >
                  {contactEmail}
                </a>
              </li>
            </ul>
          </address>

          {/* Column 4: App & Payment (Horizontal) */}
          <FooterAppPayments />
        </div>

        <div className="mt-8 border-store-border/40 border-t pt-4 text-center text-current/65 text-xs">
          <span>&copy; {businessName}. All rights reserved.</span>
        </div>
      </div>
    </footer>
  );
};
