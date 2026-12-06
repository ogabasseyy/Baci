import { QuizRoomError } from './contracts';
import { merchantScheduleSlugSchema } from './schemas/merchant-schedule-slug';
import { scheduleMerchantIdSchema } from './schemas/schedule-merchant-id';

export function parseEventsListQuery(url: URL): {
  stubKey: string;
  limit: number;
  offset: number;
} {
  const merchantId = url.searchParams.get('merchantId')?.trim();
  const merchantSlug = url.searchParams
    .get('merchantSlug')
    ?.trim()
    .toLowerCase();
  if (!merchantId && !merchantSlug) {
    throw new QuizRoomError(
      'QUIZ_INVALID_INPUT',
      'merchantId or merchantSlug query parameter is required',
      400
    );
  }
  if (merchantId && !scheduleMerchantIdSchema.safeParse(merchantId).success) {
    throw new QuizRoomError(
      'QUIZ_INVALID_INPUT',
      'merchantId must be a valid UUID',
      400
    );
  }
  if (
    merchantSlug &&
    !merchantScheduleSlugSchema.safeParse(merchantSlug).success
  ) {
    throw new QuizRoomError(
      'QUIZ_INVALID_INPUT',
      'merchantSlug must be a valid store slug',
      400
    );
  }
  const parsedLimit = Number.parseInt(
    url.searchParams.get('limit') ?? '50',
    10
  );
  const parsedOffset = Number.parseInt(
    url.searchParams.get('offset') ?? '0',
    10
  );
  return {
    stubKey: merchantId
      ? `events-snapshot:id:${merchantId}`
      : `events-snapshot:slug:${merchantSlug}`,
    limit: Number.isFinite(parsedLimit)
      ? Math.min(100, Math.max(1, parsedLimit))
      : 50,
    offset: Number.isFinite(parsedOffset) ? Math.max(0, parsedOffset) : 0,
  };
}
