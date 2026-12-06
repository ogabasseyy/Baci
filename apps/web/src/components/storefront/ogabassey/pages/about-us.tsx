'use client';
import {
  Award,
  CheckCircle2,
  ChevronRight,
  MapPin,
  ShieldCheck,
  Smile,
  Target,
  TrendingUp,
  Users,
} from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import type React from 'react';
import { useEffect } from 'react';
import { SafeHtml } from '@/components/ui/safe-html';
import type { MerchantData } from '@/hooks/merchant/types';
import { useMerchantSafe } from '@/hooks/use-merchant-client';
import { asRoute } from '@/lib/routes';
import { AboutUsMedia } from './about-us-media';
import './about-us.css';
import './about-us-location.css';

const stats = [
  { label: 'Happy Customers', value: '50k+', icon: Smile },
  { label: 'Gadgets Sold', value: '120k+', icon: TrendingUp },
  { label: 'Years of Trust', value: '5+', icon: ShieldCheck },
  { label: 'Team Members', value: '45', icon: Users },
];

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
}

export const OgabasseyV2AboutUs: React.FC<AboutProps> = ({ merchant }) => {
  const merchantContext = useMerchantSafe();
  const basePath = merchantContext?.basePath ?? '';

  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  const aboutPage = merchant?.about_page || {};
  const legacyContent = merchant?.pages?.about;

  // Use content from merchant data or fallback to defaults
  const headline = aboutPage.headline || `Making Tech Accessible & Affordable`;
  const story =
    aboutPage.story ||
    legacyContent ||
    `Your premier destination for high-quality new and pre-owned gadgets. Bridging the digital divide, one device at a time.`;
  const location = merchant?.business_address || 'Lagos, Nigeria';
  const isOgabassey = merchant?.slug === 'ogabassey';
  const mission =
    aboutPage.mission ||
    (isOgabassey
      ? 'We make it easier to afford the technology you need to learn, create and earn. Premium pre-owned smartphones, laptops and gadgets cost less to get started with. You can also save toward a device or spread payments over time.'
      : '');
  const vision =
    aboutPage.vision ||
    (isOgabassey
      ? 'We want more people to get online and take part in the digital economy. Repairs and trade-ins keep devices in use longer and help reduce electronic waste. Digital receipts help us use less paper along the way.'
      : '');

  const showOfficePhotos = isOgabassey && !aboutPage.image_url;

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
              <dd>{stat.value}</dd>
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
                'Certified Pre-Owned Devices',
                '12-Month Warranty on New Items',
                '14-Day Return Policy',
                'Secure Payment & Wallet System',
              ].map((item) => (
                <li key={item}>
                  <CheckCircle2 size={20} aria-hidden="true" />
                  {item}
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
