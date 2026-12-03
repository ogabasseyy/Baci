import {
  getPayOnDeliverySubdivisionLabel,
  normalizePayOnDeliveryCountryCode,
  type PayOnDeliveryLocation,
  type PayOnDeliveryLocationMode,
  type PayOnDeliveryLocationType,
  type PayOnDeliveryManagementState,
  type PayOnDeliveryRule,
  type PayOnDeliveryShippingZoneOption,
  type PayOnDeliveryTargetType,
} from '@baci/shared/contracts';
import type { SupabaseClient } from '@supabase/supabase-js';

function formatDecimalAmount(value: number | string | null): string | null {
  if (value === null || value === undefined) return null;
  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numeric)) return null;
  return numeric.toFixed(2);
}

interface RawRuleRow {
  id: string;
  target_type: string;
  product_id: string | null;
  brand_id: string | null;
  category_id: string | null;
  target_label_snapshot: string | null;
  effect: string;
  minimum_product_subtotal: number | null;
  maximum_product_subtotal: number | null;
  active: boolean;
  row_version: number;
  updated_at: string;
}

interface RawLocationRow {
  id: string;
  location_type: string;
  shipping_zone_id: string | null;
  country_code: string | null;
  subdivision_code: string | null;
}

interface RawShippingZoneRow {
  id: string;
  name: string;
  is_rest_of_world: boolean;
  active: boolean;
}

export async function loadMerchantPayOnDeliveryState(
  supabase: SupabaseClient,
  merchantId: string
): Promise<PayOnDeliveryManagementState> {
  const [
    settingsResult,
    featureResult,
    rulesResult,
    merchantResult,
    locationsResult,
    zonesResult,
  ] = await Promise.all([
    supabase
      .from('pay_on_delivery_settings')
      .select(
        'merchant_id, minimum_product_subtotal, maximum_product_subtotal, currency, location_mode, settings_version'
      )
      .eq('merchant_id', merchantId)
      .maybeSingle(),
    supabase
      .from('merchant_feature_settings')
      .select('pay_on_delivery_enabled')
      .eq('merchant_id', merchantId)
      .maybeSingle(),
    supabase
      .from('pay_on_delivery_rules')
      .select(
        'id, target_type, product_id, brand_id, category_id, target_label_snapshot, effect, minimum_product_subtotal, maximum_product_subtotal, active, row_version, updated_at'
      )
      .eq('merchant_id', merchantId)
      .order('active', { ascending: false })
      .order('updated_at', { ascending: false }),
    supabase
      .from('merchants')
      .select('country')
      .eq('id', merchantId)
      .maybeSingle(),
    supabase
      .from('pay_on_delivery_locations')
      .select(
        'id, location_type, shipping_zone_id, country_code, subdivision_code'
      )
      .eq('merchant_id', merchantId)
      .order('created_at', { ascending: true }),
    supabase
      .from('merchant_shipping_zones')
      .select('id, name, is_rest_of_world, active')
      .eq('merchant_id', merchantId)
      .order('created_at', { ascending: true }),
  ]);

  if (settingsResult.error) throw settingsResult.error;
  if (featureResult.error) throw featureResult.error;
  if (rulesResult.error) throw rulesResult.error;
  if (merchantResult.error) throw merchantResult.error;
  if (locationsResult.error) throw locationsResult.error;
  if (zonesResult.error) throw zonesResult.error;

  const rawRules = (rulesResult.data ?? []) as RawRuleRow[];
  const rawLocations = (locationsResult.data ?? []) as RawLocationRow[];
  const rawZones = (zonesResult.data ?? []) as RawShippingZoneRow[];

  const productIds = rawRules
    .map((rule) => rule.product_id)
    .filter((id): id is string => Boolean(id));
  const brandIds = rawRules
    .map((rule) => rule.brand_id)
    .filter((id): id is string => Boolean(id));
  const categoryIds = rawRules
    .map((rule) => rule.category_id)
    .filter((id): id is string => Boolean(id));
  const zoneIds = rawZones.map((zone) => zone.id);

  const [productsRes, brandsRes, categoriesRes, zoneLocationsRes] =
    await Promise.all([
      productIds.length > 0
        ? supabase
            .from('products')
            .select('id, name, status')
            .eq('merchant_id', merchantId)
            .in('id', productIds)
        : Promise.resolve({ data: [], error: null }),
      brandIds.length > 0
        ? supabase
            .from('brands')
            .select('id, name, is_active')
            .eq('merchant_id', merchantId)
            .in('id', brandIds)
        : Promise.resolve({ data: [], error: null }),
      categoryIds.length > 0
        ? supabase
            .from('categories')
            .select('id, name, is_active')
            .eq('merchant_id', merchantId)
            .in('id', categoryIds)
        : Promise.resolve({ data: [], error: null }),
      zoneIds.length > 0
        ? supabase
            .from('merchant_shipping_zone_locations')
            .select('zone_id')
            .in('zone_id', zoneIds)
        : Promise.resolve({ data: [], error: null }),
    ]);

  if (productsRes.error) throw productsRes.error;
  if (brandsRes.error) throw brandsRes.error;
  if (categoriesRes.error) throw categoriesRes.error;
  if (zoneLocationsRes.error) throw zoneLocationsRes.error;

  const productMap = new Map(
    (productsRes.data ?? []).map((row) => [
      row.id,
      { label: row.name, valid: row.status === 'active' },
    ])
  );
  const brandMap = new Map(
    (brandsRes.data ?? []).map((row) => [
      row.id,
      { label: row.name, valid: row.is_active === true },
    ])
  );
  const categoryMap = new Map(
    (categoriesRes.data ?? []).map((row) => [
      row.id,
      { label: row.name, valid: row.is_active === true },
    ])
  );

  const zoneLocationCounts = new Map<string, number>();
  for (const row of (zoneLocationsRes.data ?? []) as { zone_id: string }[]) {
    zoneLocationCounts.set(
      row.zone_id,
      (zoneLocationCounts.get(row.zone_id) ?? 0) + 1
    );
  }
  const zoneMap = new Map(rawZones.map((zone) => [zone.id, zone]));

  const rules: PayOnDeliveryRule[] = rawRules.map((row) => {
    const targetType = row.target_type as PayOnDeliveryTargetType;
    let targetId: string | null = null;
    let targetLabel: string | null = row.target_label_snapshot;
    let isTargetValid = true;

    if (targetType === 'all') {
      targetLabel = 'All products';
      isTargetValid = true;
    } else if (targetType === 'product') {
      targetId = row.product_id;
      const live = row.product_id ? productMap.get(row.product_id) : undefined;
      targetLabel =
        live?.label ?? row.target_label_snapshot ?? 'Deleted product';
      isTargetValid = Boolean(live?.valid);
    } else if (targetType === 'brand') {
      targetId = row.brand_id;
      const live = row.brand_id ? brandMap.get(row.brand_id) : undefined;
      targetLabel = live?.label ?? row.target_label_snapshot ?? 'Deleted brand';
      isTargetValid = Boolean(live?.valid);
    } else if (targetType === 'category') {
      targetId = row.category_id;
      const live = row.category_id
        ? categoryMap.get(row.category_id)
        : undefined;
      targetLabel =
        live?.label ?? row.target_label_snapshot ?? 'Deleted category';
      isTargetValid = Boolean(live?.valid);
    }

    return {
      id: row.id,
      targetType,
      targetId,
      targetLabel,
      isTargetValid,
      effect: row.effect === 'deny' ? 'deny' : 'allow',
      minimumProductSubtotal: formatDecimalAmount(row.minimum_product_subtotal),
      maximumProductSubtotal: formatDecimalAmount(row.maximum_product_subtotal),
      active: row.active,
      rowVersion: row.row_version,
      updatedAt: row.updated_at,
    };
  });

  const locations: PayOnDeliveryLocation[] = rawLocations.map((row) => {
    const locationType = row.location_type as PayOnDeliveryLocationType;
    if (locationType === 'shipping_zone') {
      const zone = row.shipping_zone_id
        ? zoneMap.get(row.shipping_zone_id)
        : undefined;
      return {
        id: row.id,
        locationType,
        shippingZoneId: row.shipping_zone_id,
        countryCode: null,
        subdivisionCode: null,
        label: zone?.name ?? 'Removed shipping zone',
        isActive: zone?.active === true,
      };
    }
    if (locationType === 'subdivision') {
      return {
        id: row.id,
        locationType,
        shippingZoneId: null,
        countryCode: row.country_code,
        subdivisionCode: row.subdivision_code,
        label:
          getPayOnDeliverySubdivisionLabel(row.subdivision_code) ??
          row.subdivision_code ??
          'State',
        isActive: true,
      };
    }
    return {
      id: row.id,
      locationType: 'country',
      shippingZoneId: null,
      countryCode: row.country_code,
      subdivisionCode: null,
      label: row.country_code ?? 'Country',
      isActive: true,
    };
  });

  const shippingZones: PayOnDeliveryShippingZoneOption[] = rawZones.map(
    (zone) => ({
      id: zone.id,
      name: zone.name,
      isRestOfWorld: zone.is_rest_of_world,
      active: zone.active,
      locationCount: zoneLocationCounts.get(zone.id) ?? 0,
    })
  );

  const activeAllowRuleCount = rules.filter(
    (rule) => rule.active && rule.effect === 'allow'
  ).length;
  const locationMode: PayOnDeliveryLocationMode =
    settingsResult.data?.location_mode === 'selected' ? 'selected' : 'all';
  const merchantCountryCode =
    normalizePayOnDeliveryCountryCode(merchantResult.data?.country) ?? 'NG';

  return {
    settings: {
      masterEnabled: featureResult.data?.pay_on_delivery_enabled === true,
      minimumProductSubtotal: formatDecimalAmount(
        settingsResult.data?.minimum_product_subtotal ?? null
      ),
      maximumProductSubtotal: formatDecimalAmount(
        settingsResult.data?.maximum_product_subtotal ?? null
      ),
      currency: settingsResult.data?.currency ?? 'NGN',
      locationMode,
      settingsVersion: settingsResult.data?.settings_version ?? 1,
      activeAllowRuleCount,
    },
    rules,
    locations,
    shippingZones,
    merchantCountryCode,
  };
}
