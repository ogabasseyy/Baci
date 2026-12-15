import { logger } from '@/lib/logger';
import type { MyCoverClient } from '@/lib/mycover';

const ALLOWED_PHOTO_HOSTS = [
  '.supabase.co',
  '.usebaci.com',
  'usebaci.com',
  'cdn.ogabassey.com',
  'ogabassey.com',
  'res.cloudinary.com',
];

const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
]);

/**
 * Checks whether a remote URL is an HTTPS asset hosted on an allowlisted CDN
 * or storage domain (SSRF defense before fetching device photos).
 */
export function isAllowedDevicePhotoUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') {
      return false;
    }
    const hostname = parsed.hostname.toLowerCase();
    return ALLOWED_PHOTO_HOSTS.some((entry) =>
      entry.startsWith('.')
        ? hostname.endsWith(entry) && hostname.length > entry.length
        : hostname === entry
    );
  } catch {
    return false;
  }
}

/** Validates raw JPEG, PNG, or WebP magic bytes from an uploaded buffer. */
export function hasValidImageMagicBytes(bytes: Uint8Array): boolean {
  if (bytes.length < 12) {
    return false;
  }

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return true;
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return true;
  }

  // WebP: RIFF....WEBP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return true;
  }

  return false;
}

/**
 * Resolves a device photo (customer upload blob or allowlisted HTTPS URL, or
 * pre-uploaded MyCover upload_id) into a MyCover `upload_id` for `image_url`.
 */
export async function resolveMyCoverDeviceImage(options: {
  myCover: MyCoverClient;
  uploadedFile?: File | Blob | null;
  uploadedFilename?: string;
  imageUrlOrUploadId?: string | null;
}): Promise<string> {
  const { myCover, uploadedFile, uploadedFilename, imageUrlOrUploadId } =
    options;

  if (uploadedFile) {
    if (uploadedFile.size <= 0 || uploadedFile.size > MAX_PHOTO_BYTES) {
      throw new Error('Device photo must be between 1 byte and 5MB.');
    }
    const buffer = await uploadedFile.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    if (!hasValidImageMagicBytes(bytes)) {
      throw new Error('Device photo must be a valid JPEG, PNG, or WebP image.');
    }
    const contentType =
      uploadedFile.type && ALLOWED_IMAGE_MIME_TYPES.has(uploadedFile.type)
        ? uploadedFile.type
        : 'image/jpeg';
    const uploadBlob = new Blob([bytes], { type: contentType });
    const uploaded = await myCover.uploadFile(
      uploadBlob,
      uploadedFilename || 'device-photo.jpg'
    );
    return uploaded.upload_id;
  }

  const trimmed = imageUrlOrUploadId?.trim();
  if (!trimmed) {
    throw new Error('A device photo is required to activate protection.');
  }

  // Pass through existing MyCover upload_id or non-HTTP identifier
  if (!/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }

  if (!isAllowedDevicePhotoUrl(trimmed)) {
    throw new Error(
      'Device photo URL host is not allowlisted. Please upload a photo directly.'
    );
  }

  if (typeof myCover.uploadFile !== 'function') {
    return trimmed;
  }

  const response = await fetch(trimmed, {
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    logger.warn({
      message: 'Failed to fetch allowlisted device image for MyCover upload',
      status: response.status,
      url: trimmed,
    });
    throw new Error(
      'Could not load the device photo for verification. Please upload a photo directly.'
    );
  }

  const contentType =
    response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ??
    'image/jpeg';
  if (!ALLOWED_IMAGE_MIME_TYPES.has(contentType)) {
    throw new Error(
      'Product image format is not supported for MyCover upload.'
    );
  }

  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length === 0 || bytes.length > MAX_PHOTO_BYTES) {
    throw new Error('Device photo exceeds the 5MB size limit.');
  }
  if (!hasValidImageMagicBytes(bytes)) {
    throw new Error('Device photo is not a valid JPEG, PNG, or WebP image.');
  }

  const uploaded = await myCover.uploadFile(
    new Blob([bytes], { type: contentType }),
    'device-photo.jpg'
  );
  return uploaded.upload_id;
}
