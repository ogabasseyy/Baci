import { ArrowRight, RefreshCw, ShieldCheck, Wrench } from 'lucide-react';
import { asRoute, joinRouteBasePath } from '@/lib/routes';

interface BlogContextualCommerceCalloutProps {
  basePath: string;
  category?: string | null;
  enabled: boolean;
  slug: string;
  title: string;
}

const PHONE_SIGNAL_REGEX =
  /\b(iphone|samsung|galaxy|pixel|xiaomi|redmi|poco|tecno|infinix|itel|oppo|vivo|oneplus|smartphone|phones?|imei|ios|android|esim|carrier[- ]lock)\b/i;
const HARDWARE_DEVICE_SIGNAL_REGEX =
  /\b(macbook|laptops?|notebooks?|imac|ipads?|tablets?|airpods|earbuds|headphones?|smartwatch|apple[- ]watch|playstation|ps5|xbox|nintendo|consoles?|gaming[- ]pc|starlink|routers?|power[- ]banks?|chargers?)\b/i;
const REPAIR_SIGNAL_REGEX =
  /\b(repair|screen[- ]replacement|battery[- ]replacement|battery[- ]health|battery[- ]drain|charging[- ]port|not[- ]charging|overheating|water[- ]damage|speaker[- ]issue|cracked[- ]screen)\b/i;

/**
 * Pure server-rendered contextual buyer utility bar for OgaBassey device and
 * troubleshooting guides. Returns null on non-device/industry news posts.
 */
export function BlogContextualCommerceCallout({
  basePath,
  category,
  enabled,
  slug,
  title,
}: BlogContextualCommerceCalloutProps) {
  if (!enabled) {
    return null;
  }

  const combinedText = `${title} ${slug.replace(/-/g, ' ')} ${category ?? ''}`;
  const isPhoneTopic = PHONE_SIGNAL_REGEX.test(combinedText);
  const isHardwareDeviceTopic = HARDWARE_DEVICE_SIGNAL_REGEX.test(combinedText);
  const showRepairLink = REPAIR_SIGNAL_REGEX.test(combinedText);

  if (!isPhoneTopic && !isHardwareDeviceTopic && !showRepairLink) {
    return null;
  }

  const imeiHref = asRoute(joinRouteBasePath(basePath, '/imei-check'));
  const swapHref = asRoute(joinRouteBasePath(basePath, '/swap'));
  const repairsHref = asRoute(joinRouteBasePath(basePath, '/repairs'));

  return (
    <aside
      aria-label="Buyer tools and trade-in options"
      className="mb-8 rounded-2xl border border-border bg-muted/30 p-5 sm:p-6"
    >
      <div className="mb-3">
        <p className="text-xs font-semibold uppercase tracking-wider text-primary">
          OgaBassey Buyer Tools
        </p>
        <h2 className="mt-1 text-lg font-bold text-foreground">
          {isPhoneTopic
            ? 'Buying or upgrading your phone? Verify or trade in first'
            : 'Ready to upgrade your setup? Trade in & save'}
        </h2>
      </div>

      <ul className="grid gap-3 sm:grid-cols-2">
        {isPhoneTopic ? (
          <li>
            <a
              href={imeiHref}
              className="flex items-center justify-between gap-3 rounded-xl border border-border bg-background px-4 py-3 text-sm font-semibold text-foreground transition-colors hover:border-primary hover:text-primary"
            >
              <span className="flex items-center gap-2.5">
                <ShieldCheck className="size-4 shrink-0 text-primary" />
                <span>Check IMEI &amp; Lock Status</span>
              </span>
              <ArrowRight className="size-4 shrink-0 text-muted-foreground" />
            </a>
          </li>
        ) : null}

        <li>
          <a
            href={swapHref}
            className="flex items-center justify-between gap-3 rounded-xl border border-border bg-background px-4 py-3 text-sm font-semibold text-foreground transition-colors hover:border-primary hover:text-primary"
          >
            <span className="flex items-center gap-2.5">
              <RefreshCw className="size-4 shrink-0 text-primary" />
              <span>Swap or Trade In Your Device</span>
            </span>
            <ArrowRight className="size-4 shrink-0 text-muted-foreground" />
          </a>
        </li>

        {showRepairLink ? (
          <li>
            <a
              href={repairsHref}
              className="flex items-center justify-between gap-3 rounded-xl border border-border bg-background px-4 py-3 text-sm font-semibold text-foreground transition-colors hover:border-primary hover:text-primary"
            >
              <span className="flex items-center gap-2.5">
                <Wrench className="size-4 shrink-0 text-primary" />
                <span>Book Certified Repair</span>
              </span>
              <ArrowRight className="size-4 shrink-0 text-muted-foreground" />
            </a>
          </li>
        ) : null}
      </ul>
    </aside>
  );
}
