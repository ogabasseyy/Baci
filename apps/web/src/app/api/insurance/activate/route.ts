import { type NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/api-auth';
import { checkCsrfProtection } from '@/lib/csrf';
import { hasValidImageMagicBytes } from '@/lib/insurance/upload-device-photo';
import { logger } from '@/lib/logger';
import { activateInsuranceSchema } from '@/schemas/insurance-activation';
import {
  activateOrderInsuranceForCustomer,
  InsuranceActivationError,
} from '@/services/insurance-activation';

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

function readOptionalFormField(
  formData: FormData,
  key: string
): string | undefined {
  const value = formData.get(key);
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export async function POST(request: NextRequest) {
  try {
    const auth = await authenticateApiRequest(request);
    if (auth.error || !auth.user || !auth.supabase) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { valid, response } = await checkCsrfProtection(request);
    if (!valid) {
      return response as NextResponse;
    }

    const contentType = request.headers.get('content-type') || '';
    let rawPayload: Record<string, unknown>;
    let uploadedPhoto: { blob: Blob; filename: string } | null = null;

    if (contentType.includes('multipart/form-data')) {
      let formData: FormData;
      try {
        formData = await request.formData();
      } catch {
        return NextResponse.json(
          { error: 'Malformed multipart form payload', code: 'INVALID_FORM' },
          { status: 400 }
        );
      }

      rawPayload = {
        orderId: readOptionalFormField(formData, 'orderId'),
        orderItemId: readOptionalFormField(formData, 'orderItemId'),
        gender: readOptionalFormField(formData, 'gender'),
        dateOfBirth: readOptionalFormField(formData, 'dateOfBirth'),
        imei: readOptionalFormField(formData, 'imei'),
        serialNumber: readOptionalFormField(formData, 'serialNumber'),
        deviceColor: readOptionalFormField(formData, 'deviceColor'),
        deviceMake: readOptionalFormField(formData, 'deviceMake'),
        deviceModel: readOptionalFormField(formData, 'deviceModel'),
        deviceType: readOptionalFormField(formData, 'deviceType'),
      };

      const photoEntry = formData.get('devicePhoto');
      if (photoEntry && typeof photoEntry !== 'string') {
        if (photoEntry.size <= 0 || photoEntry.size > MAX_UPLOAD_BYTES) {
          return NextResponse.json(
            {
              error: 'Device photo must be between 1 byte and 5MB.',
              code: 'INVALID_PHOTO_SIZE',
            },
            { status: 400 }
          );
        }
        const bytes = new Uint8Array(await photoEntry.arrayBuffer());
        if (!hasValidImageMagicBytes(bytes)) {
          return NextResponse.json(
            {
              error: 'Device photo must be a valid JPEG, PNG, or WebP image.',
              code: 'INVALID_PHOTO_TYPE',
            },
            { status: 400 }
          );
        }
        uploadedPhoto = {
          blob: new Blob([bytes], {
            type: photoEntry.type || 'image/jpeg',
          }),
          filename: photoEntry.name || 'device-photo.jpg',
        };
      }
    } else {
      let body: unknown;
      try {
        body = await request.json();
      } catch {
        return NextResponse.json(
          { error: 'Invalid JSON request body', code: 'INVALID_JSON' },
          { status: 400 }
        );
      }
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return NextResponse.json(
          { error: 'Invalid activation request payload', code: 'INVALID_BODY' },
          { status: 400 }
        );
      }
      rawPayload = body as Record<string, unknown>;
    }

    const parsed = activateInsuranceSchema.safeParse(rawPayload);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      return NextResponse.json(
        {
          error: firstIssue?.message || 'Invalid activation details',
          code: 'VALIDATION_ERROR',
        },
        { status: 400 }
      );
    }

    if (!uploadedPhoto) {
      return NextResponse.json(
        {
          error:
            'Please upload a clear photo of your device to activate protection.',
          code: 'PHOTO_REQUIRED',
        },
        { status: 400 }
      );
    }

    const result = await activateOrderInsuranceForCustomer({
      supabase: auth.supabase,
      input: parsed.data,
      uploadedPhoto,
    });

    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof InsuranceActivationError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status }
      );
    }

    logger.error({
      message: 'Unexpected error in /api/insurance/activate',
      error,
    });
    return NextResponse.json(
      { error: 'Internal server error', code: 'INTERNAL_ERROR' },
      { status: 500 }
    );
  }
}
