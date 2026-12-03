'use client';

import Link from 'next/link';
import { useState } from 'react';
import type { StoreRepairProduct } from '@/lib/repairs/store-repair-products';
import { asRoute } from '@/lib/routes';
import { RepairDeviceCard } from './RepairDeviceCard';

export function StoreRepairProductPicker({
  devices,
  basePath,
}: {
  devices: StoreRepairProduct[];
  basePath: string;
}) {
  const [brand, setBrand] = useState('All');
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(24);
  const brands = [
    'All',
    ...Array.from(
      new Map(
        devices.map((device) => [device.brand.toLowerCase(), device.brand])
      ).values()
    ).sort(),
  ];
  const filtered = devices.filter(
    (device) =>
      (brand === 'All' || device.brand.toLowerCase() === brand.toLowerCase()) &&
      device.displayName.toLowerCase().includes(query.trim().toLowerCase())
  );
  return (
    <div className="flex flex-col gap-5">
      <p className="text-sm text-store-background-text/70">
        Choose a device from our store catalogue for assessment. Repair options
        and pricing are confirmed after diagnosis.
      </p>
      <fieldset className="flex flex-wrap gap-2">
        <legend className="mb-3 text-sm font-semibold">Filter by brand</legend>
        {brands.map((item) => (
          <button
            type="button"
            key={item}
            aria-pressed={brand === item}
            className="min-h-11 rounded-full border border-store-border px-5 py-2.5 text-sm font-semibold aria-pressed:bg-store-primary aria-pressed:text-store-primary-text"
            onClick={() => {
              setBrand(item);
              setLimit(24);
            }}
          >
            {item}
          </button>
        ))}
      </fieldset>
      <input
        aria-label="Search devices"
        type="search"
        placeholder="Search your device"
        className="rounded-xl border border-store-border bg-store-background p-3"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setLimit(24);
        }}
      />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {filtered.slice(0, limit).map((device) => (
          <RepairDeviceCard
            key={device.productId}
            device={{
              brand: '',
              model: device.displayName,
              imageUrl: device.imageUrl,
              deviceType: device.deviceType,
            }}
            href={asRoute(
              `${basePath}/repair?product=${encodeURIComponent(device.productId)}`
            )}
          />
        ))}
      </div>
      {filtered.length === 0 && <p>No devices found.</p>}
      {filtered.length > limit && (
        <button
          type="button"
          className="min-h-11 rounded-xl border p-3"
          onClick={() => setLimit((current) => current + 24)}
        >
          Load more devices
        </button>
      )}
      <p>
        Device not listed?{' '}
        <Link className="underline" href={asRoute(`${basePath}/repair`)}>
          Describe your repair instead
        </Link>
      </p>
    </div>
  );
}
