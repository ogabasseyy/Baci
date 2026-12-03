'use client';

import {
  getPayOnDeliverySubdivisions,
  type PayOnDeliveryLocation,
  type PayOnDeliveryLocationInput,
  type PayOnDeliveryLocationMode,
  type PayOnDeliveryShippingZoneOption,
} from '@baci/shared/contracts';
import { Check, Loader2, MapPin, Save } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';

interface PodLocationsCardProps {
  locationMode: PayOnDeliveryLocationMode;
  locations: readonly PayOnDeliveryLocation[];
  shippingZones: readonly PayOnDeliveryShippingZoneOption[];
  merchantCountryCode: string;
  settingsVersion: number;
  saving: boolean;
  onSaveLocations: (input: {
    locationMode: PayOnDeliveryLocationMode;
    locations: PayOnDeliveryLocationInput[];
  }) => Promise<void>;
}

const EMPTY_LOCATIONS: readonly PayOnDeliveryLocation[] = [];
const EMPTY_ZONES: readonly PayOnDeliveryShippingZoneOption[] = [];

export function PodLocationsCard({
  locationMode = 'all',
  locations = EMPTY_LOCATIONS,
  shippingZones = EMPTY_ZONES,
  merchantCountryCode = 'NG',
  saving,
  onSaveLocations,
}: PodLocationsCardProps) {
  const [mode, setMode] = useState<PayOnDeliveryLocationMode>(locationMode);
  const [selectedZoneIds, setSelectedZoneIds] = useState<string[]>(() =>
    locations
      .filter(
        (loc) => loc.locationType === 'shipping_zone' && loc.shippingZoneId
      )
      .map((loc) => loc.shippingZoneId as string)
  );
  const [selectedSubdivisions, setSelectedSubdivisions] = useState<string[]>(
    () =>
      locations
        .filter(
          (loc) => loc.locationType === 'subdivision' && loc.subdivisionCode
        )
        .map((loc) => loc.subdivisionCode as string)
  );
  const [stateSearch, setStateSearch] = useState('');

  const zoneIdsKey = locations
    .filter((loc) => loc.locationType === 'shipping_zone' && loc.shippingZoneId)
    .map((loc) => loc.shippingZoneId as string)
    .join(',');
  const subdivisionsKey = locations
    .filter((loc) => loc.locationType === 'subdivision' && loc.subdivisionCode)
    .map((loc) => loc.subdivisionCode as string)
    .join(',');

  useEffect(() => {
    setMode(locationMode);
    setSelectedZoneIds(zoneIdsKey ? zoneIdsKey.split(',') : []);
    setSelectedSubdivisions(subdivisionsKey ? subdivisionsKey.split(',') : []);
  }, [locationMode, zoneIdsKey, subdivisionsKey]);

  const subdivisions = getPayOnDeliverySubdivisions(merchantCountryCode);
  const activeZones = shippingZones.filter((zone) => zone.active);
  const normalizedSearch = stateSearch.trim().toLowerCase();
  const filteredSubdivisions = normalizedSearch
    ? subdivisions.filter(
        (sub) =>
          sub.name.toLowerCase().includes(normalizedSearch) ||
          sub.code.toLowerCase().includes(normalizedSearch)
      )
    : subdivisions;

  const toggleZone = (zoneId: string) => {
    setSelectedZoneIds((prev) =>
      prev.includes(zoneId)
        ? prev.filter((id) => id !== zoneId)
        : [...prev, zoneId]
    );
  };

  const toggleSubdivision = (code: string) => {
    setSelectedSubdivisions((prev) =>
      prev.includes(code)
        ? prev.filter((item) => item !== code)
        : [...prev, code]
    );
  };

  const handleSave = async () => {
    const nextLocations: PayOnDeliveryLocationInput[] = [
      ...selectedZoneIds.map((shippingZoneId) => ({
        locationType: 'shipping_zone' as const,
        shippingZoneId,
        countryCode: null,
        subdivisionCode: null,
      })),
      ...selectedSubdivisions.map((subdivisionCode) => ({
        locationType: 'subdivision' as const,
        shippingZoneId: null,
        countryCode: subdivisionCode.slice(0, 2),
        subdivisionCode,
      })),
    ];
    await onSaveLocations({
      locationMode: mode,
      locations: nextLocations,
    });
  };

  const totalSelected = selectedZoneIds.length + selectedSubdivisions.length;

  return (
    <Card>
      <CardHeader>
        <div className="flex items-start gap-3">
          <div className="size-10 rounded-lg bg-primary/10 text-primary flex items-center justify-center shrink-0">
            <MapPin className="size-5" aria-hidden="true" />
          </div>
          <div>
            <CardTitle>Delivery Locations</CardTitle>
            <CardDescription>
              Allow Pay on Delivery everywhere or restrict door delivery to
              specific states and shipping zones. Store Pickup always allows Pay
              on Delivery when catalog rules match.
            </CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <fieldset className="grid grid-cols-1 sm:grid-cols-2 gap-3 border-0 p-0 m-0">
          <legend className="sr-only">Pay on Delivery location mode</legend>
          <label
            className={`cursor-pointer text-left rounded-lg border p-3.5 transition-colors ${
              mode === 'all'
                ? 'border-primary bg-primary/5'
                : 'border-border hover:border-primary/40'
            }`}
          >
            <input
              type="radio"
              name="pod-location-mode"
              value="all"
              checked={mode === 'all'}
              disabled={saving}
              onChange={() => setMode('all')}
              className="sr-only"
            />
            <p className="font-medium text-sm">All locations</p>
            <p className="text-xs text-muted-foreground mt-0.5">
              No delivery-location restrictions applied.
            </p>
          </label>
          <label
            className={`cursor-pointer text-left rounded-lg border p-3.5 transition-colors ${
              mode === 'selected'
                ? 'border-primary bg-primary/5'
                : 'border-border hover:border-primary/40'
            }`}
          >
            <input
              type="radio"
              name="pod-location-mode"
              value="selected"
              checked={mode === 'selected'}
              disabled={saving}
              onChange={() => setMode('selected')}
              className="sr-only"
            />
            <p className="font-medium text-sm">Selected states &amp; zones</p>
            <p className="text-xs text-muted-foreground mt-0.5">
              Restrict door delivery to chosen states or shipping zones.
            </p>
          </label>
        </fieldset>

        {mode === 'selected' && (
          <div className="space-y-4 pt-2 border-t">
            {totalSelected === 0 && (
              <p className="text-xs text-amber-700 dark:text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-md px-3 py-2">
                No delivery states or shipping zones selected yet. Only Store
                Pickup orders will qualify for Pay on Delivery until you select
                at least one location.
              </p>
            )}

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-medium">
                  Shipping Zones ({selectedZoneIds.length} selected)
                </h3>
                <Link
                  href="/dashboard/settings/shipping"
                  className="text-xs text-primary hover:underline"
                >
                  Manage zones
                </Link>
              </div>
              {activeZones.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No active shipping zones configured yet. You can still select
                  states directly below.
                </p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {activeZones.map((zone) => {
                    const checked = selectedZoneIds.includes(zone.id);
                    return (
                      <button
                        key={zone.id}
                        type="button"
                        aria-pressed={checked}
                        disabled={saving}
                        onClick={() => toggleZone(zone.id)}
                        className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
                          checked
                            ? 'border-primary bg-primary text-primary-foreground'
                            : 'border-border bg-background hover:border-primary/50'
                        }`}
                      >
                        {checked && (
                          <Check className="size-3.5" aria-hidden="true" />
                        )}
                        <span>{zone.name}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {subdivisions.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-sm font-medium">
                    States / Regions ({selectedSubdivisions.length} selected)
                  </h3>
                  <Input
                    type="search"
                    placeholder="Filter states..."
                    value={stateSearch}
                    onChange={(event) => setStateSearch(event.target.value)}
                    className="h-8 max-w-[200px] text-xs"
                    aria-label="Filter states"
                  />
                </div>
                <div className="flex flex-wrap gap-1.5 max-h-48 overflow-y-auto p-1">
                  {filteredSubdivisions.map((sub) => {
                    const checked = selectedSubdivisions.includes(sub.code);
                    return (
                      <button
                        key={sub.code}
                        type="button"
                        aria-pressed={checked}
                        disabled={saving}
                        onClick={() => toggleSubdivision(sub.code)}
                        className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs transition-colors ${
                          checked
                            ? 'border-primary bg-primary text-primary-foreground font-medium'
                            : 'border-border bg-background hover:border-primary/50'
                        }`}
                      >
                        {checked && (
                          <Check className="size-3" aria-hidden="true" />
                        )}
                        <span>{sub.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        <div className="flex justify-end pt-2">
          <Button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="transition-transform duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97]"
          >
            {saving ? (
              <Loader2 className="size-4 mr-2 animate-spin" />
            ) : (
              <Save className="size-4 mr-2" />
            )}
            Save locations
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
