// Template preview
'use client';

import type { RepairDeviceBrandGroup } from '@baci/shared/repairs';
import {
  Battery,
  ChevronRight,
  ClipboardCheck,
  HeartPulse,
  Laptop,
  Leaf,
  Monitor,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Wrench,
  Zap,
} from 'lucide-react';
import Link from 'next/link';
import { RepairDevicePicker } from '@/components/storefront/repairs/RepairDevicePicker';
import { StoreRepairProductPicker } from '@/components/storefront/repairs/StoreRepairProductPicker';
import type { StoreRepairProduct } from '@/lib/repairs/store-repair-products';
import { asRoute } from '@/lib/routes';
import { repairsPageStyles } from './repairs-page-styles';
import { RepairsLabHero } from './repairs-lab-hero';
import { RepairsRecyclingSection } from './repairs-recycling-section';

interface OgabasseyV2RepairsProps {
  basePath?: string;
  merchantName?: string;
  storeSlug?: string;
  omitHero?: boolean;
  /**
   * Catalogue device groups. `undefined` means the repairs catalogue flag is
   * off for this merchant — keep today's static services grid so nothing
   * breaks before the flag is enabled. An array (including an empty one)
   * means the flag is on — render the real, catalogue-driven device picker.
   */
  groups?: RepairDeviceBrandGroup[];
  storeDevices?: StoreRepairProduct[];
}

export function OgabasseyV2Repairs({
  basePath,
  groups,
  merchantName,
  storeDevices,
  omitHero = false,
  storeSlug,
}: OgabasseyV2RepairsProps) {
  const services = [
    {
      title: 'Screen Renewal',
      icon: Monitor,
      desc: "Don't let a crack end its life.",
    },
    {
      title: 'Battery Boost',
      icon: Battery,
      desc: 'Discuss battery condition and replacement options.',
    },
    {
      title: 'Port Restoration',
      icon: Smartphone,
      desc: 'Fix charging connection issues.',
    },
    {
      title: 'System Revive',
      icon: Laptop,
      desc: 'Software fixes & optimization.',
    },
  ];

  const normalizedBasePath =
    basePath !== undefined
      ? basePath.replace(/\/+$/, '')
      : storeSlug
        ? `/${storeSlug}`
        : '/ogabassey';
  const repairLink = asRoute(`${normalizedBasePath}/repair`);
  const statusLink = asRoute(`${normalizedBasePath}/repair/status`);
  const swapLink = asRoute(`${normalizedBasePath}/swap`);
  const trimmedMerchantName = merchantName?.trim();
  const serviceLabel =
    storeSlug?.toLowerCase() === 'ogabassey'
      ? 'Ogabassey Repair Service'
      : trimmedMerchantName
        ? `${trimmedMerchantName} Repair Service`
        : 'Device Repair Service';

  return (
    <div
      className={`ogabassey-repairs-surface min-h-screen bg-store-secondary pb-24 md:pb-12 flex flex-col text-store-background-text ${
        omitHero ? 'pt-0' : 'pt-4 md:pt-8'
      }`}
    >
      <style href="ogabassey-repairs-design" precedence="default">{repairsPageStyles}</style>
      <div className="ogabassey-repairs-content px-4 md:px-6 w-full flex-1 flex flex-col">
        {omitHero ? null : (
          <RepairsLabHero
            repairHref={repairLink}
            swapHref={swapLink}
            serviceLabel={serviceLabel}
          />
        )}

        <div className="mb-5 flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
          <h2 className="flex items-center gap-2 text-2xl font-bold text-store-background-text">
            <Wrench aria-hidden="true" size={21} />
            {groups ? 'Select Your Device' : 'Restoration Services'}
          </h2>
          <Link
            className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-store-border bg-store-background px-4 text-sm font-semibold"
            href={statusLink}
          >
            <ClipboardCheck aria-hidden="true" size={17} />
            Track a repair
          </Link>
        </div>
        {groups ? (
          <div className="mb-16 rounded-3xl border border-store-border bg-store-background p-4 sm:p-6">
            {storeDevices?.length ? <StoreRepairProductPicker devices={storeDevices} basePath={normalizedBasePath} /> : <RepairDevicePicker
              basePath={normalizedBasePath}
              groups={groups}
              notListedHref={repairLink}
            />}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-16">
            {services.map((service) => (
              <Link
                href={repairLink}
                aria-label={`Discuss ${service.title} repair`}
                key={service.title}
                className="bg-store-background p-5 rounded-2xl border border-store-border hover:border-store-primary/40 hover:shadow-md transition-all group cursor-pointer relative overflow-hidden"
              >
                <div className="absolute top-0 right-0 p-4 opacity-0 group-hover:opacity-100 transition-opacity text-store-primary">
                  <Zap size={40} className="opacity-10" />
                </div>
                <div className="size-12 bg-store-secondary rounded-xl flex items-center justify-center mb-4 group-hover:bg-store-primary/5 group-hover:text-store-primary transition-colors">
                  <service.icon size={24} />
                </div>
                <h3 className="font-bold text-store-background-text mb-1">
                  {service.title}
                </h3>
                <p className="text-xs text-store-background-text/55 mb-4 h-8">
                  {service.desc}
                </p>
                <div className="flex items-center justify-between mt-auto pt-3 border-t border-store-border/50">
                  <span className="text-sm font-bold text-store-primary">
                    Discuss repair
                  </span>
                  <ChevronRight
                    size={16}
                    className="text-store-background-text/30 group-hover:text-store-primary"
                  />
                </div>
              </Link>
            ))}
          </div>
        )}

        {/* The Repair Impact */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-16">
          <div className="bg-store-background p-6 rounded-2xl border border-store-border shadow-sm text-center group hover:-translate-y-1 transition-transform">
            <div className="size-14 bg-store-primary/5 text-store-primary rounded-full flex items-center justify-center mx-auto mb-4 group-hover:scale-110 transition-transform">
              <HeartPulse size={28} />
            </div>
            <h3 className="font-bold text-store-background-text mb-2">
              Extend Lifespan
            </h3>
            <p className="text-sm text-store-background-text/55">
              Extend the life of your devices. A repair may help you keep using yours. Available options
              depend on its condition and the parts required.
            </p>
          </div>
          <div className="bg-store-background p-6 rounded-2xl border border-store-border shadow-sm text-center group hover:-translate-y-1 transition-transform">
            <div className="size-14 bg-store-secondary text-store-secondary-text rounded-full flex items-center justify-center mx-auto mb-4 group-hover:scale-110 transition-transform">
              <Leaf className="ogabassey-repairs-eco-icon" size={28} />
            </div>
            <h3 className="font-bold text-store-background-text mb-2">
              Reduce E-Waste
            </h3>
            <p className="text-sm text-store-background-text/55">
              Keeping a working device in use can reduce electronic waste.
              Ask our team whether repair is suitable for yours.
            </p>
          </div>
          <div className="bg-store-background p-6 rounded-2xl border border-store-border shadow-sm text-center group hover:-translate-y-1 transition-transform">
            <div className="size-14 bg-store-accent/10 text-store-accent rounded-full flex items-center justify-center mx-auto mb-4 group-hover:scale-110 transition-transform">
              <ShieldCheck size={28} />
            </div>
            <h3 className="font-bold text-store-background-text mb-2">
              Prepare Your Device
            </h3>
            <p className="text-sm text-store-background-text/55">
              Back up your photos and files before handing over your device.
              Confirm available parts and repair terms with our team before approving a repair.
            </p>
          </div>
        </div>

        {/* Maintenance Banner */}
        <div className="bg-store-background border border-store-border rounded-2xl p-8 md:p-10 relative overflow-hidden mb-16 shadow-sm">
          <div className="relative z-10 flex flex-col md:flex-row items-center gap-8">
            <div className="size-20 bg-store-primary/5 rounded-full flex items-center justify-center text-store-primary shrink-0 border border-store-primary/10">
              <Sparkles size={40} />
            </div>
            <div className="flex-1 text-center md:text-left">
              <h3 className="text-2xl font-bold mb-2 text-store-background-text">
                Device Maintenance
              </h3>
              <p className="text-store-background-text/65 text-sm md:text-base max-w-2xl leading-relaxed">
                A charging or speaker issue may need cleaning or further inspection. Contact our team to confirm maintenance options, availability and pricing before visiting.
              </p>
            </div>
            <div className="shrink-0">
              <Link
                href={asRoute(`${normalizedBasePath}/contact`)}
                className="bg-store-background-text text-store-background font-bold py-3 px-6 rounded-xl hover:opacity-90 transition-opacity shadow-lg active:scale-95"
              >
                Contact the Store
              </Link>
            </div>
          </div>
        </div>

        {/* Recycling Section - Neutral Tones */}
        <RepairsRecyclingSection />
      </div>
    </div>
  );
}
