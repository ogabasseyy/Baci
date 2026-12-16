import * as picker from 'expo-image-picker';
import { apiClient } from '@/lib/api-client';
export async function uploadBanner(
  merchantId: string,
  target: 'custom' | 'template',
  active: { current: boolean },
  notify: (message: string) => void
) {
  const result = await picker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    base64: true,
    quality: 0.8,
  });
  if (!active.current || result.canceled) return;
  const bytes = result.assets[0]?.base64;
  if (!bytes || bytes.length > 2800000) {
    notify('Choose an image under 2 MB.');
    return;
  }
  const photo = await apiClient<{ url?: string; assetId?: string }>(
    '/api/builder/mobile-draft',
    {
      method: 'POST',
      body: JSON.stringify({ action: 'upload', bytes, merchantId, target }),
    }
  );
  if (!active.current) return;
  if (target === 'custom' ? !photo.assetId : !photo.url) throw Error();
  return photo;
}
