import { Leaf, Wrench } from 'lucide-react';
import Link from 'next/link';
import type { MerchantData } from '@/hooks/merchant/types';
import { asRoute } from '@/lib/routes';
import { AccessStoreReviews } from './access-store-reviews';

export function AccessFooterIntro({
  stamp = false,
  merchant,
  basePath,
}: {
  stamp?: boolean;
  merchant?: MerchantData;
  basePath: string;
}) {
  const placeId = merchant?.feature_settings?.google_place_id;
  const showReviews =
    merchant?.feature_settings?.google_reviews_enabled === true &&
    typeof placeId === 'string' &&
    placeId.trim();
  return (
    <>
      <style href="ogabassey-access-footer" precedence="high">{`
        .oa-footer-intro,.oa-store-reviews{padding:48px 16px;color:var(--store-background-text,#171717)}
        .oa-footer-intro{display:flex;gap:32px;align-items:center;justify-content:space-between;border-bottom:1px solid var(--ogabassey-border,#ddd)}
        .oa-footer-intro h2,.oa-store-reviews h2{font-size:clamp(32px,4vw,56px);line-height:1.08;letter-spacing:-.045em;font-weight:800;margin:8px 0 16px}
        .oa-footer-intro p,.oa-store-reviews p{line-height:1.6}.oa-footer-kicker{font-size:11px;text-transform:uppercase;letter-spacing:.12em}
        .oa-footer-intro>a{padding:16px 24px;border-radius:99px;background:var(--store-primary,#c52228);color:var(--store-primary-text,#fff);white-space:nowrap;font-weight:700}
        .oa-footer-green{display:flex;align-items:center;gap:10px;font-size:13px;margin-top:20px}.oa-footer-green svg{color:#27804b;flex-shrink:0}
        .oa-review-actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px 20px;margin:18px 0 8px}
        .oa-review-actions button{min-height:44px;padding:10px 20px;border-radius:99px;background:var(--store-primary,#c52228);color:var(--store-primary-text,#fff);font-weight:700}
        .oa-review-actions a{display:inline-flex;align-items:center;min-height:44px;text-decoration:underline;text-underline-offset:4px}
        .oa-store-review-list{display:flex;gap:16px;overflow-x:auto;margin-top:24px;scroll-snap-type:x proximity;padding-bottom:12px}
        .oa-store-review-list article{flex:0 0 min(320px,85vw);padding:24px;border:1px solid var(--ogabassey-border,#ddd);border-radius:20px;scroll-snap-align:start;background:var(--ogabassey-surface,var(--store-background,#fff))}
        .oa-store-review-list blockquote{margin:16px 0;font-size:14px;line-height:1.6}.oa-store-review-list a{font-size:13px;text-decoration:underline;text-underline-offset:4px}
        @media(min-width:768px){.oa-footer-intro,.oa-store-reviews{padding-inline:24px}}
        @media(max-width:640px){.oa-footer-intro{align-items:start;flex-direction:column}}
      `}</style>
      {showReviews ? <AccessStoreReviews placeId={placeId} stamp={stamp} /> : null}
      <section className="oa-footer-intro" aria-label="Keep good tech going">
        <div>
          {stamp ? (
            <>
              <p className="oa-footer-kicker"><Wrench aria-hidden="true" size={17} /> Repairs</p>
              <h2>Keep good tech going.</h2>
              <p>Cracked screen or a battery that won’t last? Get a repair quote.</p>
            </>
          ) : (
            <>
              <h2>Your next chapter starts here.</h2>
              <p>Good tech. More possibilities. A little help along the way.</p>
              <p className="oa-footer-green">
                <Leaf size={20} aria-hidden="true" /> We love the environment. Let’s
                keep good tech going.
              </p>
              <p>Digital receipts. One less piece of paper.</p>
            </>
          )}
        </div>
        <Link
          className="inline-flex min-h-6 min-w-6 items-center"
          href={asRoute(`${basePath}/repairs`)}
          prefetch={false}
        >
          Meet your repair team ↗
        </Link>
      </section>
    </>
  );
}
