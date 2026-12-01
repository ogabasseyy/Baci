import { fetchWithCsrf } from '@/lib/api-client';
import { deleteUploadedImage } from '@/lib/delete-uploaded-image';
import { uploadImage } from '@/lib/storage';

export interface SubmitFirstProductInput {
  merchantId: string;
  name: string;
  priceText: string;
  stockText: string;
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
  const trimmedStock = input.stockText.trim();
  const numericStock = Number(trimmedStock);

  if (!trimmedName) {
    throw new Error('Please enter a product name.');
  }
  if (!Number.isFinite(numericPrice) || numericPrice <= 0) {
    throw new Error('Please enter a valid price greater than 0.');
  }
  if (!trimmedStock || !Number.isInteger(numericStock) || numericStock < 0) {
    throw new Error('Please enter a valid stock quantity (0 or more).');
  }

  let uploadedUrl: string | null = null;
  const images: Array<{ url: string; alt: string; order: number }> = [];
  if (input.photoDataUrl) {
    uploadedUrl = await uploadImage(input.photoDataUrl);
    if (uploadedUrl) {
      images.push({ url: uploadedUrl, alt: trimmedName, order: 0 });
    }
  }

  let response: Response;
  try {
    response = await fetchWithCsrf('/api/products', {
      method: 'POST',
      headers: {
        'x-baci-merchant-id': input.merchantId,
      },
      body: JSON.stringify({
        name: trimmedName,
        price: numericPrice,
        description: input.description.trim() || undefined,
        category: input.category.trim() || undefined,
        brand: input.brand.trim() || input.businessName?.trim() || undefined,
        stock: numericStock,
        manage_stock: true,
        status: 'active',
        images: images.length > 0 ? images : undefined,
      }),
    });
  } catch (error) {
    if (uploadedUrl) {
      await deleteUploadedImage(uploadedUrl).catch(() => undefined);
    }
    throw error;
  }

  if (!response.ok) {
    if (uploadedUrl) {
      await deleteUploadedImage(uploadedUrl).catch(() => undefined);
    }
    const payload = (await response.json().catch(() => null)) as {
      error?: string;
    } | null;
    throw new Error(payload?.error || 'Could not publish product.');
  }

  return trimmedName;
}
