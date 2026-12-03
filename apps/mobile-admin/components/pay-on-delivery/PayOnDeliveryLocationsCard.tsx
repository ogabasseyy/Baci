import {
  getPayOnDeliverySubdivisions,
  type PayOnDeliveryLocation,
  type PayOnDeliveryLocationInput,
  type PayOnDeliveryLocationMode,
  type PayOnDeliveryShippingZoneOption,
} from '@baci/shared/contracts';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useTheme } from '@/hooks/useTheme';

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
  const [selectedZoneIds, setSelectedZoneIds] = useState<string[]>([]);
  const [selectedSubdivisions, setSelectedSubdivisions] = useState<string[]>(
    []
  );
  const [search, setSearch] = useState('');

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

  const activeZones = shippingZones.filter((z) => z.active);
  const subdivisions = getPayOnDeliverySubdivisions(merchantCountryCode);
  const normalizedSearch = search.trim().toLowerCase();
  const filteredSubdivisions = normalizedSearch
    ? subdivisions.filter((sub) =>
        sub.name.toLowerCase().includes(normalizedSearch)
      )
    : subdivisions;

  const toggleZone = (id: string) =>
    setSelectedZoneIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  const toggleSubdivision = (code: string) =>
    setSelectedSubdivisions((prev) =>
      prev.includes(code)
        ? prev.filter((item) => item !== code)
        : [...prev, code]
    );

  const handleSave = () => {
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
    void onSaveLocations({ locationMode: mode, locations: nextLocations });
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
                      onPress={() => toggleZone(zone.id)}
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
                      onPress={() => toggleSubdivision(sub.code)}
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

const styles = StyleSheet.create({
  card: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 16,
    gap: 12,
  },
  title: { fontSize: 16, fontWeight: '700' },
  subtitle: { fontSize: 12 },
  modeRow: { flexDirection: 'row', gap: 8 },
  modeBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  section: { gap: 12 },
  group: { gap: 8 },
  groupTitle: { fontSize: 13, fontWeight: '600' },
  searchInput: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
  },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 7,
    minHeight: 34,
    justifyContent: 'center',
  },
  saveBtn: {
    minHeight: 44,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
