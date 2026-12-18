import { Building2, Mail, MessageCircle, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { asRoute } from '@/lib/routes';
import { BUSINESS_FAQ_ITEMS } from '@/lib/storefront/business-faq-items';
import { BusinessServicePillars } from './business-service-pillars';

export interface OgabasseyBusinessPageProps {
  basePath: string;
  businessAddress?: string;
  merchantName: string;
  supportEmail?: string;
  supportPhone?: string;
  whatsappNumber?: string;
}

const BUYBACK_STEPS = [
  {
    title: 'Send your device list',
    detail:
      'Share brand, model, storage/RAM, quantity, and general condition. Keep serial numbers, IMEIs, and staff data out of initial enquiries.',
  },
  {
    title: 'Review preliminary valuation',
    detail:
      'Receive an initial valuation range for cash settlement or upgrade credit toward replacement laptops, phones, or tablets.',
  },
  {
    title: 'Confirm ownership & inspect',
    detail:
      'Verify company ownership and authority to sell, remove MDM/iCloud/FRP locks, and complete physical grading at our Ikeja office or agreed Lagos handover.',
  },
  {
    title: 'Approve final offer & settle',
    detail:
      'Any grade adjustments are confirmed before handover. Receive bank transfer settlement or apply verified credit toward your next order.',
  },
] as const;

function buildWhatsappHref(rawNumber?: string): string | undefined {
  const digits = rawNumber?.replace(/\D/g, '');
  if (!digits || digits.length < 10) return undefined;
  const text = encodeURIComponent(
    'Hello Ogabassey Business team, we would like to enquire about corporate device buyback or fleet repairs.'
  );
  return `https://wa.me/${digits}?text=${text}`;
}

export function OgabasseyBusinessPage({
  basePath,
  businessAddress,
  merchantName,
  supportEmail,
  supportPhone,
  whatsappNumber,
}: OgabasseyBusinessPageProps) {
  const prefix = basePath === '/' ? '' : basePath.replace(/\/+$/, '');
  const mailtoHref = supportEmail
    ? `mailto:${supportEmail}?subject=${encodeURIComponent(`${merchantName} Business Buyback / Fleet Repair Enquiry`)}`
    : undefined;
  const whatsappHref = buildWhatsappHref(whatsappNumber || supportPhone);

  return (
    <main className="bg-store-background text-store-background-text">
      <section className="border-b border-store-border bg-store-secondary/40">
        <div className="mx-auto max-w-6xl px-4 py-12 md:px-6 md:py-16">
          <p className="mb-3 inline-flex items-center gap-2 rounded-full border border-store-primary/30 bg-store-primary/10 px-3 py-1 text-xs font-bold uppercase tracking-wider text-store-primary">
            <Building2 size={14} aria-hidden="true" /> Ogabassey Services
            Limited · For Business
          </p>
          <h1 className="max-w-3xl text-3xl font-extrabold tracking-tight md:text-5xl">
            Corporate Device Buyback &amp; Fleet Repair in Lagos
          </h1>
          <p className="mt-4 max-w-2xl text-base leading-7 text-store-background-text/75 md:text-lg">
            Retiring 10 to 100+ office laptops, phones, or tablets—or keeping a
            staff fleet running longer? Work directly with {merchantName} and{' '}
            <strong>Ogabassey Repair Service</strong> for transparent
            valuations, upfront repair quotes, and honest end-of-life guidance.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            {mailtoHref && (
              <a
                href={mailtoHref}
                className="inline-flex min-h-11 items-center gap-2 rounded-full bg-store-primary px-6 py-3 text-sm font-bold text-store-primary-text transition-opacity hover:opacity-90"
              >
                <Mail size={16} aria-hidden="true" /> Email Corporate Desk
              </a>
            )}
            {whatsappHref && (
              <a
                href={whatsappHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-11 items-center gap-2 rounded-full border border-store-border bg-store-background px-6 py-3 text-sm font-bold text-store-background-text transition-colors hover:border-store-primary"
              >
                <MessageCircle size={16} aria-hidden="true" /> WhatsApp Business
                Desk
              </a>
            )}
            <Link
              href={asRoute(`${prefix}/contact`)}
              prefetch={false}
              className="inline-flex min-h-11 items-center rounded-full border border-store-border px-6 py-3 text-sm font-semibold text-store-background-text transition-colors hover:border-store-primary"
            >
              Contact Details
            </Link>
          </div>
          {businessAddress && (
            <p className="mt-4 text-sm text-store-background-text/65">
              Headquarters &amp; inspection desk: {businessAddress}
            </p>
          )}
        </div>
      </section>

      <div className="mx-auto max-w-6xl space-y-12 px-4 py-12 md:px-6 md:py-16">
        <BusinessServicePillars prefix={prefix} />

        <section
          aria-labelledby="buyback-steps-title"
          className="rounded-3xl border border-store-border p-6 md:p-8"
        >
          <h2
            id="buyback-steps-title"
            className="text-2xl font-bold tracking-tight"
          >
            How Corporate Buyback Works
          </h2>
          <ol className="mt-6 grid gap-4 md:grid-cols-4">
            {BUYBACK_STEPS.map((step, index) => (
              <li
                key={step.title}
                className="rounded-2xl border border-store-border/70 bg-store-secondary/25 p-4"
              >
                <p className="text-xs font-bold uppercase tracking-wider text-store-primary">
                  Step {index + 1}
                </p>
                <h3 className="mt-1 font-bold text-base">{step.title}</h3>
                <p className="mt-2 text-sm leading-6 text-store-background-text/75">
                  {step.detail}
                </p>
              </li>
            ))}
          </ol>
        </section>

        <section
          aria-labelledby="data-safety-title"
          className="rounded-3xl border border-store-border bg-store-secondary/35 p-6 md:p-8"
        >
          <div className="flex items-start gap-3">
            <ShieldCheck
              size={24}
              className="mt-0.5 shrink-0 text-store-primary"
              aria-hidden="true"
            />
            <div>
              <h2 id="data-safety-title" className="text-xl font-bold">
                Data Preparation, Device Verification &amp; Honest Limits
              </h2>
              <p className="mt-2 text-sm leading-6 text-store-background-text/75">
                Before releasing devices for buyback or repair, your team is
                responsible for backing up files and removing corporate MDM
                enrollment, iCloud Activation Lock, and Google account locks.
                Devices that remain locked, lack proof of ownership, or cannot
                be repaired are quoted or returned separately. We do not issue
                third-party certified data destruction or recycling certificates
                unless explicitly agreed in writing with a licensed downstream
                processor.
              </p>
              <div className="mt-4 flex flex-wrap gap-4 text-sm font-semibold">
                <Link
                  href={asRoute(`${prefix}/imei-check`)}
                  prefetch={false}
                  className="underline underline-offset-4"
                >
                  Verify Phone IMEI Status
                </Link>
                <Link
                  href={asRoute(`${prefix}/swap`)}
                  prefetch={false}
                  className="underline underline-offset-4"
                >
                  Individual Swap &amp; Trade-In
                </Link>
                <Link
                  href={asRoute(`${prefix}/about`)}
                  prefetch={false}
                  className="underline underline-offset-4"
                >
                  About {merchantName}
                </Link>
              </div>
            </div>
          </div>
        </section>

        <section aria-labelledby="business-faq-title">
          <h2 id="business-faq-title" className="text-2xl font-bold">
            Business &amp; Corporate FAQ
          </h2>
          <dl className="mt-4 grid gap-4 md:grid-cols-2">
            {BUSINESS_FAQ_ITEMS.map((item) => (
              <div
                key={item.question}
                className="rounded-2xl border border-store-border/80 bg-store-secondary/20 p-5"
              >
                <dt className="font-bold text-sm">{item.question}</dt>
                <dd className="mt-2 text-sm leading-6 text-store-background-text/75">
                  {item.answer}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      </div>
    </main>
  );
}
