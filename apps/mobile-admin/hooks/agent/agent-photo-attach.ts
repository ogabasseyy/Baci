import * as ImagePicker from 'expo-image-picker';
import { supabase } from '@/lib/supabase';
import { readUploadBytes } from '@/lib/upload/readUploadBytes';
import type { AttachedAgentPhoto } from '@/stores/agent-store';

const ALLOWED_EXTS = ['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif'];
const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
]);

function normalizeImageMediaType(rawMimeType?: string | null): string {
  const normalized = rawMimeType?.trim().toLowerCase() ?? '';
  if (normalized === 'image/jpg') return 'image/jpeg';
  if (ALLOWED_MIME_TYPES.has(normalized)) return normalized;
  return 'image/jpeg';
}

function extensionForMediaType(mediaType: string): string {
  switch (mediaType) {
    case 'image/png':
      return 'png';
    case 'image/webp':
      return 'webp';
    case 'image/heic':
      return 'heic';
    case 'image/heif':
      return 'heif';
    default:
      return 'jpg';
  }
}

export interface UploadedAgentImageRef {
  idempotencyKey: string;
  localUri: string;
  storagePath: string;
  publicUrl: string;
}

export async function pickAgentPhoto(
  source: 'camera' | 'library'
): Promise<AttachedAgentPhoto | null> {
  const permission =
    source === 'camera'
      ? await ImagePicker.requestCameraPermissionsAsync()
      : await ImagePicker.requestMediaLibraryPermissionsAsync();

  if (permission.status !== 'granted') {
    throw new Error(
      source === 'camera'
        ? 'Camera permission is needed to take a product photo.'
        : 'Photo library permission is needed to attach a photo.'
    );
  }

  const options: ImagePicker.ImagePickerOptions = {
    mediaTypes: ['images'],
    allowsEditing: true,
    quality: 0.65,
    base64: true,
  };

  const result =
    source === 'camera'
      ? await ImagePicker.launchCameraAsync(options)
      : await ImagePicker.launchImageLibraryAsync(options);

  if (result.canceled || !result.assets?.[0]) {
    return null;
  }

  const asset = result.assets[0];
  if (!asset.base64) {
    throw new Error('Could not read the selected photo. Please try another.');
  }

  const mediaType = normalizeImageMediaType(asset.mimeType);
  const base64MediaType = detectBase64ImageMediaType(asset.base64, mediaType);
  const fileName =
    asset.fileName || `snap-${Date.now()}.${extensionForMediaType(mediaType)}`;

  return {
    uri: asset.uri,
    mediaType,
    dataUrl: `data:${base64MediaType};base64,${asset.base64}`,
    fileName,
  };
}

export function detectBase64ImageMediaType(
  base64: string,
  fallback: string
): string {
  const head = base64.trimStart();
  if (head.startsWith('/9j/')) return 'image/jpeg';
  if (head.startsWith('iVBOR')) return 'image/png';
  if (head.startsWith('UklGR')) return 'image/webp';
  return fallback;
}

/**
 * Deterministic single-upload helper for Tier 3 `EditableDraftProductCard`:
 * - If `cachedRef` already holds an upload for the exact `(idempotencyKey, photo.uri)`,
 *   returns it directly without calling `storage.upload` a second time.
 * - Otherwise uploads to `${merchantId}/products/agent-${idempotencyKey}.${fileExt}`
 *   with `upsert: true`, guaranteeing lost-response retries produce identical `imageUrls`
 *   and identical SQL `request_hash` with at most one Storage object!
 */
export async function uploadAgentProductPhotoOnce(input: {
  merchantId: string;
  idempotencyKey: string;
  photo: Pick<AttachedAgentPhoto, 'uri' | 'mediaType'>;
  cachedRef: UploadedAgentImageRef | null;
}): Promise<UploadedAgentImageRef> {
  if (
    input.cachedRef &&
    input.cachedRef.idempotencyKey === input.idempotencyKey &&
    input.cachedRef.localUri === input.photo.uri
  ) {
    return input.cachedRef;
  }

  const rawExt =
    input.photo.uri
      .split('?')[0]
      .split('/')
      .pop()
      ?.split('.')
      .pop()
      ?.toLowerCase() || 'jpg';
  const fileExt = ALLOWED_EXTS.includes(rawExt) ? rawExt : 'jpg';
  const storagePath = `${input.merchantId}/products/agent-${input.idempotencyKey}.${fileExt}`;
  const bytes = await readUploadBytes(input.photo.uri);

  const { error } = await supabase.storage
    .from('media')
    .upload(storagePath, bytes, {
      contentType:
        input.photo.mediaType ||
        `image/${fileExt === 'jpg' ? 'jpeg' : fileExt}`,
      upsert: true,
    });

  if (error) {
    throw new Error(`Photo upload failed: ${error.message}`);
  }

  const {
    data: { publicUrl },
  } = supabase.storage.from('media').getPublicUrl(storagePath);

  return {
    idempotencyKey: input.idempotencyKey,
    localUri: input.photo.uri,
    storagePath,
    publicUrl,
  };
}
