import {
  buildPayOnDeliveryLocationInputs,
  extractPayOnDeliveryLocationSelection,
  getPayOnDeliverySubdivisions,
  type PayOnDeliveryLocation,
  type PayOnDeliveryLocationInput,
  type PayOnDeliveryLocationMode,
  type PayOnDeliveryShippingZoneOption,
} from '@baci/shared/contracts';
import { useEffect, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { useTheme } from '@/hooks/useTheme';
import { styles } from './PayOnDeliveryLocationsCard.styles';

interface PayOnDeliveryLocationsCardProps {
  locationMode: PayOnDeliveryLocationMode;
  locations: readonly PayOnDeliveryLocation[];
  shippingZones: readonly PayOnDeliveryShippingZoneOption[];
  merchantCountryCode: string;
  settingsVersion: number;
  busy: boolean;
  onSaveLocations: (input: {
    locationMode: PayOnDeliveryLocationMode;
    locations: PayOnDeliveryLocationInput[];
  }) => Promise<void>;
}

const EMPTY_LOCATIONS: readonly PayOnDeliveryLocation[] = [];
const EMPTY_ZONES: readonly PayOnDeliveryShippingZoneOption[] = [];

export function PayOnDeliveryLocationsCard({
  locationMode = 'all',
  locations = EMPTY_LOCATIONS,
  shippingZones = EMPTY_ZONES,
  merchantCountryCode = 'NG',
  busy,
  onSaveLocations,
}: PayOnDeliveryLocationsCardProps) {
  const { colors, shadows } = useTheme();
  const [mode, setMode] = useState<PayOnDeliveryLocationMode>(locationMode);
  const [selectedCountries, setSelectedCountries] = useState<string[]>([]);
  const [selectedZoneIds, setSelectedZoneIds] = useState<string[]>([]);
  const [selectedSubdivisions, setSelectedSubdivisions] = useState<string[]>(
    []
  );
  const [search, setSearch] = useState('');

  const { countriesKey, zoneIdsKey, subdivisionsKey } =
    extractPayOnDeliveryLocationSelection(locations);

  useEffect(() => {
    setMode(locationMode);
    setSelectedCountries(countriesKey ? countriesKey.split(',') : []);
    setSelectedZoneIds(zoneIdsKey ? zoneIdsKey.split(',') : []);
    setSelectedSubdivisions(subdivisionsKey ? subdivisionsKey.split(',') : []);
  }, [locationMode, countriesKey, zoneIdsKey, subdivisionsKey]);

  const activeZones = shippingZones.filter((z) => z.active);
  const subdivisions = getPayOnDeliverySubdivisions(merchantCountryCode);
  const normalizedSearch = search.trim().toLowerCase();
  const filteredSubdivisions = normalizedSearch
    ? subdivisions.filter((sub) =>
        sub.name.toLowerCase().includes(normalizedSearch)
      )
    : subdivisions;

  const toggle = (
    setter: React.Dispatch<React.SetStateAction<string[]>>,
    value: string
  ) =>
    setter((prev) =>
      prev.includes(value) ? prev.filter((i) => i !== value) : [...prev, value]
    );

  const handleSave = () => {
    void onSaveLocations({
      locationMode: mode,
      locations: buildPayOnDeliveryLocationInputs(
        selectedCountries,
        selectedZoneIds,
        selectedSubdivisions
      ),
    });
  };

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.card, borderColor: colors.border },
        shadows.sm,
      ]}
    >
      <Text style={[styles.title, { color: colors.text }]}>
        Delivery Locations
      </Text>
      <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
        Store Pickup always allows Pay on Delivery when catalog rules match.
      </Text>

      <View style={styles.modeRow}>
        {(
          [
            { key: 'all', label: 'All locations' },
            { key: 'selected', label: 'Selected states & zones' },
          ] as const
        ).map((option) => {
          const active = mode === option.key;
          return (
            <Pressable
              key={option.key}
              disabled={busy}
              onPress={() => setMode(option.key)}
              accessibilityRole="radio"
              accessibilityState={{ checked: active }}
              style={[
                styles.modeBtn,
                {
                  borderColor: active ? colors.primary : colors.border,
                  backgroundColor: active
                    ? colors.primaryLight
                    : colors.background,
                },
              ]}
            >
              <Text
                style={{
                  color: active ? colors.primary : colors.text,
                  fontWeight: active ? '700' : '500',
                  fontSize: 13,
                }}
              >
                {option.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {mode === 'selected' && (
        <View style={styles.section}>
          {selectedCountries.length > 0 && (
            <View style={styles.group}>
              <Text style={[styles.groupTitle, { color: colors.text }]}>
                Countries ({selectedCountries.length})
              </Text>
              <View style={styles.chipWrap}>
                {selectedCountries.map((code) => (
                  <Pressable
                    key={code}
                    disabled={busy}
                    onPress={() => toggle(setSelectedCountries, code)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: true }}
                    style={[
                      styles.chip,
                      {
                        borderColor: colors.primary,
                        backgroundColor: colors.primary,
                      },
                    ]}
                  >
                    <Text
                      style={{
                        color: colors.textOnPrimary,
                        fontSize: 12,
                        fontWeight: '700',
                      }}
                    >
                      {code} ×
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>
          )}
          {activeZones.length > 0 && (
            <View style={styles.group}>
              <Text style={[styles.groupTitle, { color: colors.text }]}>
                Shipping Zones ({selectedZoneIds.length})
              </Text>
              <View style={styles.chipWrap}>
                {activeZones.map((zone) => {
                  const active = selectedZoneIds.includes(zone.id);
                  return (
                    <Pressable
                      key={zone.id}
                      disabled={busy}
                      onPress={() => toggle(setSelectedZoneIds, zone.id)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      style={[
                        styles.chip,
                        {
                          borderColor: active ? colors.primary : colors.border,
                          backgroundColor: active
                            ? colors.primary
                            : colors.background,
                        },
                      ]}
                    >
                      <Text
                        style={{
                          color: active ? colors.textOnPrimary : colors.text,
                          fontSize: 12,
                          fontWeight: active ? '700' : '500',
                        }}
                      >
                        {zone.name}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          )}

          {subdivisions.length > 0 && (
            <View style={styles.group}>
              <Text style={[styles.groupTitle, { color: colors.text }]}>
                States / Regions ({selectedSubdivisions.length})
              </Text>
              <TextInput
                value={search}
                onChangeText={setSearch}
                placeholder="Filter states..."
                placeholderTextColor={colors.textSecondary}
                style={[
                  styles.searchInput,
                  {
                    backgroundColor: colors.background,
                    borderColor: colors.border,
                    color: colors.text,
                  },
                ]}
              />
              <View style={styles.chipWrap}>
                {filteredSubdivisions.map((sub) => {
                  const active = selectedSubdivisions.includes(sub.code);
                  return (
                    <Pressable
                      key={sub.code}
                      disabled={busy}
                      onPress={() => toggle(setSelectedSubdivisions, sub.code)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      style={[
                        styles.chip,
                        {
                          borderColor: active ? colors.primary : colors.border,
                          backgroundColor: active
                            ? colors.primary
                            : colors.background,
                        },
                      ]}
                    >
                      <Text
                        style={{
                          color: active ? colors.textOnPrimary : colors.text,
                          fontSize: 12,
                          fontWeight: active ? '700' : '500',
                        }}
                      >
                        {sub.name}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          )}
        </View>
      )}

      <Pressable
        onPress={handleSave}
        disabled={busy}
        accessibilityRole="button"
        style={({ pressed }) => [
          styles.saveBtn,
          {
            backgroundColor: colors.primary,
            opacity: busy ? 0.6 : 1,
            transform: [{ scale: pressed ? 0.97 : 1 }],
          },
        ]}
      >
        <Text style={{ color: colors.textOnPrimary, fontWeight: '700' }}>
          Save Locations
        </Text>
      </Pressable>
    </View>
  );
}
