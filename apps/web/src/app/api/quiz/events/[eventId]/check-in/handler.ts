import { type NextRequest, NextResponse } from 'next/server';
import {
  QuizAppAttestationError,
  quizAppAttestationErrorResponse,
} from '@/app/api/quiz/_shared/quiz-app-attestation-error';
import {
  QuizAppOnlyError,
  quizAppOnlyErrorResponse,
} from '@/app/api/quiz/_shared/quiz-app-only-error';
import {
  readQuizDeviceFingerprint,
  requireQuizV2Contract,
  requireQuizV2Runtime,
} from '@/app/api/quiz/_shared/quiz-v2-contract';
import {
  invalidInputResponse,
  isQuizAgeGateError,
  parseJsonBody,
  prizeGuardErrorResponse,
  quizAgeGateErrorResponse,
  quizRpcClientErrorResponse,
  rejectQuizIdentityMismatch,
  requireQuizCsrf,
  requireQuizUser,
  rpcErrorResponse,
} from '@/app/api/quiz/_shared/route-helpers';
import { enforceQuizStartGuards } from '@/app/api/quiz/attempts/start/v2-start-guards';
import { logger } from '@/lib/logger';
import { claimQuizPlayerPassToken } from '@/lib/quiz/claim-quiz-player-pass-token';
import { resolveQuizDevice } from '@/lib/quiz/quiz-device-hash';
import {
  getQuizEdgeWorkerUrl,
  getQuizTicketSecret,
} from '@/lib/quiz/quiz-edge-config';
import { signQuizEdgeAdmissionTicket } from '@/lib/quiz/quiz-edge-ticket';
import { issueQuizPlayerPass } from '@/lib/quiz/quiz-player-pass';
import { QuizProductionNotApprovedError } from '@/lib/quiz-compliance-gate';
import {
  quizEdgeAdmissionRpcResultSchema,
  quizEdgeCheckInParamsSchema,
  quizEdgeCheckInRequestSchema,
  quizEdgePassSubjectSchema,
} from '@/schemas/quiz-edge-check-in';
import { matchesQuizRpcError } from './matches-quiz-rpc-error';

const APP_CHECK_HEADER = 'X-Firebase-AppCheck';
const CHALLENGE_HEADER = 'X-Baci-Quiz-Attestation-Nonce';
const TICKET_GRACE_MS = 60_000;
export async function handleQuizCheckIn(
  request: NextRequest,
  context: { params: Promise<{ eventId: string }> },
  bootstrapOnly: boolean
) {
  const disabled = () =>
    NextResponse.json(
      { enabled: false },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  if (bootstrapOnly && process.env.QUIZ_EDGE_ADMISSION_ENABLED !== 'true')
    return disabled();
  const auth = await requireQuizUser(request, { requireFreshSession: true });
  if (auth.response) return auth.response;

  const csrfResponse = await requireQuizCsrf(request);
  if (csrfResponse) return csrfResponse;
  const contractResponse = requireQuizV2Contract(request);
  if (contractResponse) return contractResponse;

  const parsedParams = quizEdgeCheckInParamsSchema.safeParse(
    await context.params
  );
  if (!parsedParams.success) {
    return invalidInputResponse(parsedParams.error.flatten().fieldErrors);
  }
  const { eventId } = parsedParams.data;

  const { body, response } = await parseJsonBody(request);
  if (response) return response;
  const parsedBody = quizEdgeCheckInRequestSchema.safeParse(body);
  if (!parsedBody.success) {
    return invalidInputResponse(parsedBody.error.flatten().fieldErrors);
  }
  const mismatch = rejectQuizIdentityMismatch(
    parsedBody.data.expectedUserId,
    auth.user.id
  );
  if (mismatch) return mismatch;
  const edgeBaseUrl = getQuizEdgeWorkerUrl();
  const ticketSecret = getQuizTicketSecret();
  if (!edgeBaseUrl || !ticketSecret) {
    return NextResponse.json(
      {
        error: 'Quiz edge rooms are not configured',
        code: 'QUIZ_EDGE_NOT_CONFIGURED',
      },
      { status: 503 }
    );
  }
  const rawFingerprint = request.headers.get('X-Baci-Quiz-Device-Fingerprint');
  const fingerprint = readQuizDeviceFingerprint(request);
  if (rawFingerprint !== null && !fingerprint) {
    return invalidInputResponse({ deviceFingerprint: ['Invalid header'] });
  }
  const runtimeResponse = await requireQuizV2Runtime(auth.supabase);
  if (runtimeResponse) return runtimeResponse;

  try {
    await enforceQuizStartGuards(
      auth.supabase,
      eventId,
      auth.user.id,
      auth.authMethod,
      request.headers.get(APP_CHECK_HEADER)?.trim() || null,
      request.headers.get(CHALLENGE_HEADER)?.trim() || null
    );
  } catch (error) {
    if (error instanceof QuizAppAttestationError) {
      return quizAppAttestationErrorResponse(error);
    }
    if (error instanceof QuizAppOnlyError) {
      return quizAppOnlyErrorResponse(error);
    }
    if (isQuizAgeGateError(error)) return quizAgeGateErrorResponse(error);
    if (error instanceof QuizProductionNotApprovedError) {
      return prizeGuardErrorResponse(error);
    }
    return rpcErrorResponse();
  }
  const device = resolveQuizDevice(request, fingerprint ?? undefined);
  const deviceHash = device.deviceHash;
  if (!deviceHash) {
    return invalidInputResponse({
      deviceFingerprint: ['Device identity is required'],
    });
  }
  const withCookie = (result: NextResponse) => {
    if ('cookieToSet' in device && device.cookieToSet) {
      result.cookies.set(device.cookieToSet);
    }
    return result;
  };
  if (
    process.env.QUIZ_EDGE_ADMISSION_ENABLED === 'true' &&
    (bootstrapOnly ||
      request.headers.get('X-Baci-Quiz-Pass-Version') === 'bqp1')
  ) {
    const projection = await auth.supabase.rpc(
      'get_quiz_edge_pass_subject_v1',
      { p_event_id: eventId }
    );
    if (projection.error) {
      if (
        matchesQuizRpcError(
          projection.error,
          '42501',
          'verified_email_required'
        )
      ) {
        return NextResponse.json(
          {
            code: 'QUIZ_VERIFIED_EMAIL_REQUIRED',
            error: 'Verify your email before joining the quiz.',
          },
          { status: 403 }
        );
      }
      return quizRpcClientErrorResponse(projection.error) ?? rpcErrorResponse();
    }
    if (projection.data !== null) {
      const subject = quizEdgePassSubjectSchema.safeParse(projection.data);
      if (
        !subject.success ||
        subject.data.eventId !== eventId ||
        subject.data.userId !== auth.user.id
      )
        return rpcErrorResponse();
      if (!fingerprint || auth.authMethod !== 'bearer')
        return NextResponse.json(
          {
            error: 'Native device identity required',
            code: 'QUIZ_DEVICE_REQUIRED',
          },
          { status: 403 }
        );
      if (subject.data.mode !== 'live') return rpcErrorResponse();
      const appCheck = await claimQuizPlayerPassToken(
        edgeBaseUrl,
        request.headers.get(APP_CHECK_HEADER),
        {
          eventId,
          userId: auth.user.id,
          deviceHash,
          checkInRequestId: parsedBody.data.checkInRequestId,
        }
      );
      if (appCheck === 'unavailable') return rpcErrorResponse();
      if (appCheck === 'denied')
        return NextResponse.json(
          {
            code: 'QUIZ_ATTESTATION_REQUIRED',
            error: 'Device attestation required',
          },
          { status: 401 }
        );
      return NextResponse.json(
        {
          ...issueQuizPlayerPass(
            subject.data,
            deviceHash,
            fingerprint,
            ticketSecret
          ),
          edgeBaseUrl,
        },
        { headers: { 'Cache-Control': 'private, no-store' } }
      );
    }
  }
  if (bootstrapOnly) return disabled();

  const { data, error } = await auth.supabase.rpc('check_in_quiz_event_v2', {
    p_event_id: eventId,
    p_device_hash: deviceHash,
    p_accepted_rules_version: parsedBody.data.acceptedRulesVersion,
    p_terms_accepted: parsedBody.data.termsAccepted,
    p_check_in_request_id: parsedBody.data.checkInRequestId,
    p_app_version: parsedBody.data.appVersion,
    p_platform: parsedBody.data.platform,
    p_integrity_tier: parsedBody.data.integrityTier,
  });

  if (error) {
    if (matchesQuizRpcError(error, 'QZ062', 'quiz_edge_check_in_required')) {
      return withCookie(
        NextResponse.json(
          {
            code: 'QUIZ_EDGE_CHECK_IN_REQUIRED',
            error: 'This event requires the new quiz check-in.',
          },
          { status: 409 }
        )
      );
    }
    return withCookie(quizRpcClientErrorResponse(error) ?? rpcErrorResponse());
  }

  const parsedAdmission = quizEdgeAdmissionRpcResultSchema.safeParse(data);
  if (!parsedAdmission.success) {
    logger.error({
      event: 'check_in_quiz_event_v2_invalid_projection',
      issues: parsedAdmission.error.issues,
      message: 'check_in_quiz_event_v2 returned an invalid projection',
      eventId,
      userId: auth.user.id,
    });
    return withCookie(rpcErrorResponse());
  }

  const admission = parsedAdmission.data;
  const endsAtMs = Date.parse(admission.endsAt);
  const ticket = signQuizEdgeAdmissionTicket(
    {
      userId: admission.userId,
      customerId: admission.customerId,
      merchantId: admission.merchantId,
      eventId: admission.eventId,
      roomId: admission.roomId,
      admissionId: admission.admissionId,
      deviceHash,
      leaderboardUsername: admission.leaderboardUsername,
      expiresAtMs:
        (Number.isFinite(endsAtMs) ? endsAtMs : Date.now() + 3_600_000) +
        TICKET_GRACE_MS,
      mode: admission.mode,
    },
    ticketSecret
  );

  return withCookie(
    NextResponse.json(
      {
        admissionId: admission.admissionId,
        eventId: admission.eventId,
        merchantId: admission.merchantId,
        roomId: admission.roomId,
        roomIndex: admission.roomIndex,
        leaderboardUsername: admission.leaderboardUsername,
        maxAttempts: admission.maxAttempts,
        startsAt: admission.startsAt,
        endsAt: admission.endsAt,
        rulesVersion: admission.rulesVersion,
        reused: admission.reused,
        backendMode: 'edge_rooms' as const,
        edgeBaseUrl,
        ticket,
      },
      { status: 200 }
    )
  );
}
