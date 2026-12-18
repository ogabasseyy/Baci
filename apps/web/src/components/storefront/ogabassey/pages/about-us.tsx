'use client';
import {
  Award,
  CheckCircle2,
  ChevronRight,
  MapPin,
  Target,
  Users,
} from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import type React from 'react';
import { SafeHtml } from '@/components/ui/safe-html';
import type { MerchantData } from '@/hooks/merchant/types';
import { useMerchantSafe } from '@/hooks/use-merchant-client';
import { asRoute } from '@/lib/routes';
import type { MerchantReviewAuthority } from '@/lib/storefront-trust/merchant-trust-profile-types';
import { AboutUsMedia } from './about-us-media';
import { buildAboutStats } from './about-us-stats';
import { OGABASSEY_DEFAULT_MISSION } from './ogabassey-default-mission';
import { OGABASSEY_DEFAULT_STORY } from './ogabassey-default-story';
import { OGABASSEY_DEFAULT_VISION } from './ogabassey-default-vision';
import './about-us.css';
import './about-us-location.css';

const values = [
  {
    title: 'Quality First',
    desc: 'We never compromise. Every device is rigorously tested to ensure it meets our premium standards.',
    icon: Award,
    tone: 'red',
  },
  {
    title: 'Customer Obsession',
    desc: 'Your happiness is our KPI. From pre-sales to after-support, we are with you every step.',
    icon: Users,
    tone: 'red',
  },
  {
    title: 'Accessibility',
    desc: "Tech shouldn't break the bank. We offer competitive pricing and flexible swap options.",
    icon: Target,
    tone: 'green',
  },
];

interface AboutProps {
  merchant?: Partial<MerchantData>;
  returnWindowDays?: number;
  reviewAuthority?: MerchantReviewAuthority;
}

export const OgabasseyV2AboutUs: React.FC<AboutProps> = ({
  merchant,
  returnWindowDays,
  reviewAuthority,
}) => {
  const merchantContext = useMerchantSafe();
  const basePath = merchantContext?.basePath ?? '';

  const aboutPage = merchant?.about_page || {};
  const legacyContent = merchant?.pages?.about;
  const isOgabassey = merchant?.slug === 'ogabassey';

  // Use content from merchant data or fallback to defaults
  const headline = aboutPage.headline || `Making Tech Accessible & Affordable`;
  const story =
    aboutPage.story ||
    legacyContent ||
    (isOgabassey
      ? OGABASSEY_DEFAULT_STORY
      : `Your premier destination for high-quality new and pre-owned gadgets. Bridging the digital divide, one device at a time.`);
  const location = merchant?.business_address || 'Lagos, Nigeria';
  const mission =
    aboutPage.mission || (isOgabassey ? OGABASSEY_DEFAULT_MISSION : '');
  const vision =
    aboutPage.vision || (isOgabassey ? OGABASSEY_DEFAULT_VISION : '');

  const showOfficePhotos = isOgabassey && !aboutPage.image_url;
  const stats = buildAboutStats({
    isOgabassey,
    returnWindowDays,
    reviewAuthority,
  });

  return (
    <div className="oga-about">
      <header className="oga-about-hero">
        <div className="oga-about-wrap">
          <p className="oga-about-eyebrow">Our Story</p>
          <h1>{headline}</h1>
          <p className="oga-about-intro">{story.substring(0, 150)}...</p>
        </div>
      </header>

      <div className="oga-about-wrap">
        <dl className="oga-about-stats">
          {stats.map((stat) => (
            <div key={stat.label}>
              <stat.icon size={22} aria-hidden="true" />
              <dt>{stat.label}</dt>
              <dd>
                {stat.href ? (
                  <a
                    href={stat.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline decoration-current/40 underline-offset-4 hover:decoration-current"
                  >
                    {stat.value}
                  </a>
                ) : (
                  stat.value
                )}
              </dd>
            </div>
          ))}
        </dl>

        <section
          className="oga-about-story"
          aria-labelledby="oga-about-story-title"
        >
          <div>
            <h2 id="oga-about-story-title">
              Built on Trust, <br />
              Driven by Technology.
            </h2>
            <SafeHtml html={story} className="oga-about-copy" />
            <ul className="oga-about-checks">
              {[
                { label: 'Certified Pre-Owned Devices' },
                { label: '14-Day Return Policy', path: isOgabassey ? '/returns' : undefined },
                {
                  label: isOgabassey
                    ? 'Ogabassey Repair Service (Diagnostics & Repairs)'
                    : '12-Month Warranty on New Items',
                  path: isOgabassey ? '/repairs' : undefined,
                },
                {
                  label: isOgabassey
                    ? 'Swap & Trade-In Upgrade Program'
                    : 'Secure Payment & Wallet System',
                  path: isOgabassey ? '/swap' : undefined,
                },
                ...(isOgabassey
                  ? [
                      {
                        label: 'Pre-Purchase Phone IMEI Safety Verification',
                        path: '/imei-check',
                      },
                    ]
                  : []),
              ].map((item) => (
                <li key={item.label}>
                  <CheckCircle2 size={20} aria-hidden="true" />
                  {item.path ? (
                    <Link
                      href={asRoute(`${basePath}${item.path}`)}
                      prefetch={false}
                      className="underline decoration-current/35 underline-offset-4 hover:decoration-current"
                    >
                      {item.label}
                    </Link>
                  ) : (
                    item.label
                  )}
                </li>
              ))}
            </ul>
          </div>
          <figure
            className="oga-about-location"
            data-photo={Boolean(aboutPage.image_url)}
            data-office-photos={showOfficePhotos}
          >
            {aboutPage.image_url && (
              <Image
                src={aboutPage.image_url}
                alt="Our Team"
                fill
                sizes="(max-width: 767px) 100vw, 42vw"
              />
            )}
            {showOfficePhotos && (
              <Image
                className="oga-about-office-team"
                unoptimized
                src="https://cdn.ogabassey.com/core-assets/storefront/ogabassey/ikeja-team-2023-215c0d3b0d86.webp"
                alt="The Ogabassey team in Ikeja"
                width={1280}
                height={854}
                sizes="(max-width: 767px) 100vw, 42vw"
                loading="lazy"
              />
            )}
            <figcaption className="oga-about-location-label">
              {showOfficePhotos ? (
                <Image
                  className="oga-about-office-detail"
                  unoptimized
                  src="https://cdn.ogabassey.com/core-assets/storefront/ogabassey/ikeja-office-2023-31cff88cab3d.webp"
                  alt="Inside the Ogabassey Ikeja office"
                  width={480}
                  height={360}
                  sizes="144px"
                  loading="lazy"
                />
              ) : (
                <MapPin size={24} aria-hidden="true" />
              )}
              <div>
                <p>Our Headquarters</p>
                <p>{location}</p>
              </div>
            </figcaption>
          </figure>
        </section>

        {(mission || vision) && (
          <div className="oga-about-purpose">
            {mission && (
              <section aria-labelledby="oga-about-mission">
                <h2 id="oga-about-mission">Our Mission</h2>
                <p className="oga-about-copy">{mission}</p>
              </section>
            )}
            {vision && (
              <section aria-labelledby="oga-about-vision">
                <h2 id="oga-about-vision">Our Vision</h2>
                <p className="oga-about-copy">{vision}</p>
              </section>
            )}
          </div>
        )}

        <AboutUsMedia content={aboutPage} isOgabassey={isOgabassey} />

        <section
          className="oga-about-values"
          aria-labelledby="oga-about-values-title"
        >
          <h2 id="oga-about-values-title">Why We Do What We Do</h2>
          <p className="oga-about-copy">
            Our core values guide every decision we make, ensuring you get the
            best experience possible.
          </p>
          <ul>
            {values.map((value) => (
              <li key={value.title}>
                <div className="oga-about-value-icon" data-tone={value.tone}>
                  <value.icon size={24} aria-hidden="true" />
                </div>
                <h3>{value.title}</h3>
                <p>{value.desc}</p>
              </li>
            ))}
          </ul>
        </section>

        <section
          className="oga-about-cta"
          aria-labelledby="oga-about-cta-title"
        >
          <div>
            <h2 id="oga-about-cta-title">Ready to upgrade?</h2>
            <p>
              Join thousands of satisfied customers and experience the
              difference today.
            </p>
          </div>
          <Link href={asRoute(basePath || '/')} prefetch={false}>
            Start Shopping <ChevronRight size={20} aria-hidden="true" />
          </Link>
        </section>
      </div>
    </div>
  );
};
