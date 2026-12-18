import { createClient } from '@/lib/supabase/client';

export async function deleteUploadedImage(
  publicUrl: string,
  bucket: string = 'images'
): Promise<void> {
  const marker = `/storage/v1/object/public/${bucket}/`;
  const markerIndex = publicUrl.indexOf(marker);
  if (markerIndex === -1) return;

  const rawPath = publicUrl.slice(markerIndex + marker.length).split('?')[0];
  let filePath: string;
  try {
    filePath = decodeURIComponent(rawPath);
  } catch {
    return;
  }
  if (!filePath) return;

  const supabase = createClient();
  const { error } = await supabase.storage.from(bucket).remove([filePath]);
  if (error) {
    console.error('Error removing uploaded image:', error);
  }
}
