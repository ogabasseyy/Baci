'use client';

import {
  buildPayOnDeliveryLocationInputs,
  extractPayOnDeliveryLocationSelection,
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

function LocationChip({
  label,
  checked,
  disabled,
  onClick,
}: {
  label: string;
  checked: boolean;
  disabled: boolean;
  onClick: () => void;
}) {
  const tone = checked
    ? 'border-primary bg-primary text-primary-foreground'
    : 'border-border bg-background hover:border-primary/50';
  return (
    <button
      type="button"
      aria-pressed={checked}
      disabled={disabled}
      onClick={onClick}
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${tone}`}
    >
      {checked && <Check className="size-3" aria-hidden="true" />}
      <span>{label}</span>
    </button>
  );
}

export function PodLocationsCard({
  locationMode = 'all',
  locations = EMPTY_LOCATIONS,
  shippingZones = EMPTY_ZONES,
  merchantCountryCode = 'NG',
  saving,
  onSaveLocations,
}: PodLocationsCardProps) {
  const [mode, setMode] = useState<PayOnDeliveryLocationMode>(locationMode);
  const { countriesKey, zoneIdsKey, subdivisionsKey } =
    extractPayOnDeliveryLocationSelection(locations);
  const [selectedCountries, setSelectedCountries] = useState<string[]>([]);
  const [selectedZoneIds, setSelectedZoneIds] = useState<string[]>([]);
  const [selectedSubdivisions, setSelectedSubdivisions] = useState<string[]>(
    []
  );
  const [stateSearch, setStateSearch] = useState('');

  useEffect(() => {
    setMode(locationMode);
    setSelectedCountries(countriesKey ? countriesKey.split(',') : []);
    setSelectedZoneIds(zoneIdsKey ? zoneIdsKey.split(',') : []);
    setSelectedSubdivisions(subdivisionsKey ? subdivisionsKey.split(',') : []);
  }, [locationMode, countriesKey, zoneIdsKey, subdivisionsKey]);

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

  const toggleItem = (
    setter: React.Dispatch<React.SetStateAction<string[]>>,
    value: string
  ) =>
    setter((prev) =>
      prev.includes(value)
        ? prev.filter((item) => item !== value)
        : [...prev, value]
    );

  const nextLocations = buildPayOnDeliveryLocationInputs(
    selectedCountries,
    selectedZoneIds,
    selectedSubdivisions
  );

  const handleSave = async () => {
    await onSaveLocations({ locationMode: mode, locations: nextLocations });
  };

  const totalSelected = nextLocations.length;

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
          {(
            [
              {
                key: 'all',
                title: 'All locations',
                desc: 'No delivery-location restrictions applied.',
              },
              {
                key: 'selected',
                title: 'Selected states & zones',
                desc: 'Restrict door delivery to chosen states or shipping zones.',
              },
            ] as const
          ).map((option) => (
            <label
              key={option.key}
              className={`cursor-pointer text-left rounded-lg border p-3.5 transition-colors ${
                mode === option.key
                  ? 'border-primary bg-primary/5'
                  : 'border-border hover:border-primary/40'
              }`}
            >
              <input
                type="radio"
                name="pod-location-mode"
                value={option.key}
                checked={mode === option.key}
                disabled={saving}
                onChange={() => setMode(option.key)}
                className="sr-only"
              />
              <p className="font-medium text-sm">{option.title}</p>
              <p className="text-xs text-muted-foreground mt-0.5">
                {option.desc}
              </p>
            </label>
          ))}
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

            {selectedCountries.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-sm font-medium">
                  Countries ({selectedCountries.length})
                </h3>
                <div className="flex flex-wrap gap-2">
                  {selectedCountries.map((code) => (
                    <LocationChip
                      key={code}
                      label={`${code} ×`}
                      checked={true}
                      disabled={saving}
                      onClick={() => toggleItem(setSelectedCountries, code)}
                    />
                  ))}
                </div>
              </div>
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
                  {activeZones.map((zone) => (
                    <LocationChip
                      key={zone.id}
                      label={zone.name}
                      checked={selectedZoneIds.includes(zone.id)}
                      disabled={saving}
                      onClick={() => toggleItem(setSelectedZoneIds, zone.id)}
                    />
                  ))}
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
                  {filteredSubdivisions.map((sub) => (
                    <LocationChip
                      key={sub.code}
                      label={sub.name}
                      checked={selectedSubdivisions.includes(sub.code)}
                      disabled={saving}
                      onClick={() =>
                        toggleItem(setSelectedSubdivisions, sub.code)
                      }
                    />
                  ))}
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
