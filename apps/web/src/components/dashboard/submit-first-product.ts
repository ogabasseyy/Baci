import { fetchWithCsrf } from '@/lib/api-client';
import { uploadImage } from '@/lib/storage';

const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

export function readProductPhotoFile(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    return Promise.reject(
      new Error('Please choose an image file (PNG, JPG, or WebP).')
    );
  }
  if (file.size > MAX_PHOTO_BYTES) {
    return Promise.reject(new Error('Image must be 5 MB or smaller.'));
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      typeof reader.result === 'string'
        ? resolve(reader.result)
        : reject(new Error('Could not read image file'));
    reader.onerror = () => reject(new Error('Could not read image file'));
    reader.readAsDataURL(file);
  });
}

export interface SubmitFirstProductInput {
  name: string;
  priceText: string;
  description: string;
  category: string;
  brand: string;
  businessName?: string | null;
  photoDataUrl: string | null;
}

export async function submitFirstProduct(
  input: SubmitFirstProductInput
): Promise<string> {
  const trimmedName = input.name.trim();
  const numericPrice = Number(input.priceText.replaceAll(',', '').trim());

  if (!trimmedName) {
    throw new Error('Please enter a product name.');
  }
  if (!Number.isFinite(numericPrice) || numericPrice <= 0) {
    throw new Error('Please enter a valid price greater than 0.');
  }

  const images: Array<{ url: string; alt: string; order: number }> = [];
  if (input.photoDataUrl) {
    const uploadedUrl = await uploadImage(input.photoDataUrl);
    if (uploadedUrl) {
      images.push({ url: uploadedUrl, alt: trimmedName, order: 0 });
    }
  }

  const response = await fetchWithCsrf('/api/products', {
    method: 'POST',
    body: JSON.stringify({
      name: trimmedName,
      price: numericPrice,
      description: input.description.trim() || undefined,
      category: input.category.trim() || undefined,
      brand: input.brand.trim() || input.businessName?.trim() || undefined,
      stock: 10,
      manage_stock: true,
      status: 'active',
      images: images.length > 0 ? images : undefined,
    }),
  });

  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as {
      error?: string;
    } | null;
    throw new Error(payload?.error || 'Could not publish product.');
  }

  return trimmedName;
}
