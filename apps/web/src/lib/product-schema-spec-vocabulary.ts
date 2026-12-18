import { normalizeProductSchemaSpecLabel } from './normalize-product-schema-spec-label';
import { KEY_SPEC_CATEGORIES } from './storefront-specs/spec-taxonomy';

const SPEC_LABEL_TO_KEY: Record<string, string> = {
  '3 5mm headphone jack': 'has_headphone_jack',
  '3 5mm jack': 'has_headphone_jack',
  android: 'android_version',
  'android version': 'android_version',
  'back camera': 'main_camera_mp',
  'battery capacity': 'battery_mah',
  bluetooth: 'bluetooth_version',
  build: 'build_materials',
  'card slot': 'card_slot_type',
  'card slot type': 'card_slot_type',
  'charging port': 'usb_type',
  'charging speed': 'charging_watt',
  chip: 'chipset',
  chipset: 'chipset',
  charging: 'charging_watt',
  colors: 'available_colors',
  connector: 'usb_type',
  cpu: 'cpu_cores',
  dimensions: 'dimensions_mm',
  'display protection': 'display_protection',
  'display resolution': 'display_resolution',
  'display type': 'display_type',
  'fast charge': 'charging_watt',
  'fast charging': 'charging_watt',
  fingerprint: 'fingerprint_type',
  'fingerprint sensor': 'fingerprint_type',
  'fm radio': 'has_fm_radio',
  'front camera': 'front_camera_mp',
  radio: 'has_fm_radio',
  gpu: 'gpu',
  'has ois': 'has_ois',
  'internal storage': 'storage_gb',
  'ip rating': 'ip_rating',
  'main camera': 'main_camera_mp',
  'dual camera': 'main_camera_mp',
  'primary camera': 'main_camera_mp',
  'quad camera': 'main_camera_mp',
  'rear camera': 'main_camera_mp',
  'single camera': 'main_camera_mp',
  'triple camera': 'main_camera_mp',
  'memory card slot': 'card_slot_type',
  models: 'model_numbers',
  nfc: 'has_nfc',
  ois: 'has_ois',
  'network technology': 'network_technology',
  technology: 'network_technology',
  'operating system': 'android_version',
  os: 'android_version',
  'peak brightness': 'display_peak_brightness',
  'pixel density': 'display_ppi',
  processing: 'cpu_cores',
  ram: 'ram_gb',
  'reverse charging': 'has_reverse_charging',
  resolution: 'display_resolution',
  'screen size': 'screen_size_inches',
  'selfie camera': 'front_camera_mp',
  sim: 'sim_type',
  'sim type': 'sim_type',
  'sd card slot': 'card_slot_type',
  soc: 'chipset',
  speakers: 'has_stereo_speakers',
  storage: 'storage_gb',
  'storage options': 'storage_gb',
  'usb port': 'usb_type',
  'video recording': 'rear_camera_video',
  wifi: 'wifi_bands',
  'wired charging': 'charging_watt',
  'wireless charging': 'wireless_charging_watt',
  usb: 'usb_type',
};

export function getProductSchemaSpecKeyForLabel(
  value: string,
  section?: string
) {
  const normalizedLabel = normalizeProductSchemaSpecLabel(value);
  if (normalizedLabel === 'technology') {
    const normalizedSection = section
      ? normalizeProductSchemaSpecLabel(section)
      : undefined;
    return normalizedSection === 'network'
      ? SPEC_LABEL_TO_KEY[normalizedLabel]
      : undefined;
  }
  if (normalizedLabel === 'android') {
    const normalizedSection = section
      ? normalizeProductSchemaSpecLabel(section)
      : undefined;
    return normalizedSection === 'platform'
      ? SPEC_LABEL_TO_KEY[normalizedLabel]
      : undefined;
  }
  if (normalizedLabel === 'resolution') {
    const normalizedSection = section
      ? normalizeProductSchemaSpecLabel(section)
      : undefined;
    if (
      normalizedSection === 'display' ||
      normalizedSection?.includes('screen')
    ) {
      return SPEC_LABEL_TO_KEY[normalizedLabel];
    }
    if (
      normalizedSection?.includes('selfie') ||
      normalizedSection?.includes('front')
    ) {
      return 'front_camera_mp';
    }
    if (
      normalizedSection === 'imaging' ||
      normalizedSection === 'camera' ||
      normalizedSection?.includes('imaging') ||
      normalizedSection?.includes('main') ||
      normalizedSection?.includes('rear') ||
      normalizedSection?.includes('back') ||
      normalizedSection?.includes('primary')
    ) {
      return 'main_camera_mp';
    }
    return SPEC_LABEL_TO_KEY[normalizedLabel];
  }
  return SPEC_LABEL_TO_KEY[normalizedLabel];
}

const PRODUCT_KEY_SPEC_PROPERTY_IDS = new Set(
  KEY_SPEC_CATEGORIES.flatMap((category) =>
    category.fields.map((field) => field.key)
  )
);

export function getProductSchemaSpecKeyForPropertyId(propertyId: string) {
  const normalizedId = propertyId.trim().toLowerCase().replace(/-/g, '_');
  if (PRODUCT_KEY_SPEC_PROPERTY_IDS.has(normalizedId)) {
    return normalizedId;
  }

  return getProductSchemaSpecKeyForLabel(normalizedId.replace(/_/g, ' '));
}

const SPEC_CONCEPT_ALIASES: Record<string, string> = {
  battery: 'battery_mah',
  'battery capacity': 'battery_mah',
  'display type': 'display_type',
  durability: 'ip_rating',
  'dust and water resistance': 'ip_rating',
  'ingress protection': 'ip_rating',
  'ip rating': 'ip_rating',
  loudspeaker: 'has_stereo_speakers',
  panel: 'display_type',
  'panel type': 'display_type',
  'screen type': 'display_type',
  'water and dust resistance': 'ip_rating',
  'water resistance': 'ip_rating',
  'wi fi': 'wifi_bands',
  wlan: 'wifi_bands',
};

const DISPLAY_PANEL_TECH_PATTERN =
  /\b(?:amoled|oled|lcd|ips|tft|ltpo|retina|mini[\s-]?led|micro[\s-]?led|qled|poled|panel|hz)\b/i;
const DISPLAY_SIZE_PATTERN =
  /^\s*\d+(?:\.\d+)?\s*(?:"|''|″|in(?:ch(?:es)?)?|-?inch(?:es)?|cm|mm)\b/i;
const DISPLAY_RESOLUTION_PATTERN = /\b\d{3,5}\s*[x×]\s*\d{3,5}\b/i;

function resolveDisplayLabelConcept(
  value: unknown,
  normalizedSection?: string
): string {
  if (typeof value === 'string') {
    if (DISPLAY_PANEL_TECH_PATTERN.test(value)) {
      return 'display_type';
    }
    if (DISPLAY_SIZE_PATTERN.test(value)) {
      return 'screen_size_inches';
    }
    if (DISPLAY_RESOLUTION_PATTERN.test(value)) {
      return 'display_resolution';
    }
    return normalizedSection ? `${normalizedSection}:display` : 'display';
  }
  return 'display_type';
}

function resolveCameraSectionConcept(
  normalizedSection: string | undefined,
  frontKey: string,
  rearKey: string,
  allowUnsectionedRear: boolean
): string | undefined {
  if (
    normalizedSection?.includes('selfie') ||
    normalizedSection?.includes('front')
  ) {
    return frontKey;
  }
  if (
    (allowUnsectionedRear && !normalizedSection) ||
    normalizedSection === 'camera' ||
    normalizedSection?.includes('main') ||
    normalizedSection?.includes('rear') ||
    normalizedSection?.includes('back') ||
    normalizedSection?.includes('primary') ||
    (allowUnsectionedRear && normalizedSection?.includes('video'))
  ) {
    return rearKey;
  }
  return undefined;
}

export function resolveProductSchemaSpecConcept(
  label: string,
  sectionName?: string,
  value?: unknown
): string {
  const canonicalKey = getProductSchemaSpecKeyForLabel(label, sectionName);
  if (canonicalKey) {
    return canonicalKey;
  }

  const normalizedLabel = normalizeProductSchemaSpecLabel(label);
  const normalizedSection = sectionName
    ? normalizeProductSchemaSpecLabel(sectionName)
    : undefined;

  if (normalizedLabel === 'display') {
    return resolveDisplayLabelConcept(value, normalizedSection);
  }
  const isDisplaySection =
    normalizedSection === 'display' || normalizedSection?.includes('screen');
  if (isDisplaySection && normalizedLabel === 'type') {
    return 'display_type';
  }
  if (isDisplaySection && normalizedLabel === 'size') {
    return 'screen_size_inches';
  }
  if (normalizedLabel === 'brightness') {
    return 'display_peak_brightness';
  }
  if (
    (normalizedSection === 'battery' || normalizedSection?.includes('power')) &&
    normalizedLabel === 'capacity'
  ) {
    return 'battery_mah';
  }
  if (normalizedLabel === 'protection') {
    return normalizedSection === 'display' ||
      normalizedSection?.includes('screen')
      ? 'display_protection'
      : 'ip_rating';
  }
  if (normalizedLabel === 'video') {
    const cameraVideo = resolveCameraSectionConcept(
      normalizedSection,
      'front_camera_video',
      'rear_camera_video',
      true
    );
    if (cameraVideo) {
      return cameraVideo;
    }
  }
  if (normalizedLabel === 'features') {
    const cameraFeatures = resolveCameraSectionConcept(
      normalizedSection,
      'front_camera_features',
      'rear_camera_features',
      false
    );
    if (cameraFeatures) {
      return cameraFeatures;
    }
  }

  const aliasedConcept = SPEC_CONCEPT_ALIASES[normalizedLabel];
  if (aliasedConcept) {
    return aliasedConcept;
  }

  return normalizedSection
    ? `${normalizedSection}:${normalizedLabel}`
    : normalizedLabel;
}
