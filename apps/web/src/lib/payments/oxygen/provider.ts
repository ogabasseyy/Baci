import 'server-only';
import type { OxygenProviderDiagnostic } from '@/schemas/oxygen-provider-diagnostic';
import type {
  oxygenActiveLoanCode,
  oxygenStatementRequiredCode,
} from './booking-rejection';
import {
  awaitOxygenTokenWithinBudget,
  createOxygenBudgetFetchSignal,
  getOxygenCallBudget,
  isOxygenCallBudgetExhausted,
  OxygenBudgetTimeoutError,
} from './call-budget';
import type { oxygenExistingBvnCode } from './existing-bvn';
import { oxygenInvalidOtpCode } from './otp-rejection';
import {
  oxygenApprovalRejectionDiagnostic,
  oxygenDiagnostic,
  readOxygenFailureDiagnostic,
} from './provider-diagnostic';
import {
  readApprovalOtpRejection,
  readBoundedOxygenJsonBody,
  recognizeOxygenHttpRejectionCode,
} from './provider-response';
import type { OxygenObservedResponse } from './response-evidence';
import {
  type OxygenEnvironment,
  oxygenProviderOrigins,
} from './runtime-configuration';
import type { OxygenRuntimeRpc } from './runtime-service';
import type { oxygenStatementLinkSentCode } from './statement-linking';
import { OxygenTransportError } from './transport';

const paths = {
  banks: '/v1/eligibility/banks',
  name_enquiry: '/v1/partner-loans/name-enquiry',
  create: '/v1/loan-request/create',
  resend_existing: '/v1/loan-request/retrigger/otp/existing/user',
  resend_new: '/v1/loan-request/retrigger/otp/new/user',
  validate_existing: '/v1/loan-request/validate/existing/user',
  validate_new: '/v1/loan-request/validate/new/user',
  kyc: '/v1/loan-request/validate/kyc/status',
  nin: '/v1/loan-request/validate/nin',
  selfie: '/v1/loan-request/validate/selfie',
  address: '/v1/loan-request/validate/address',
  eligibility: '/v1/loan-request/get',
  book: '/v1/partner-loans/book-loan',
  details: '/v1/partner-loans/details',
  cancel: '/v1/partner-loans/cancel',
  approval_otp: '/v1/partner-loans/approve-loan/trigger-otp',
  approve: '/v1/partner-loans/approve-loan',
  payment: '/v1/partner-loans/split-payment-setup/confirmation',
  upfront_link: '/v1/partner-loans/send/split/payment-setup',
  repayment_link: '/v1/partner-loans/send/payment-setup',
} as const;
export type OxygenProviderOperation = keyof typeof paths;
export class OxygenProviderFailure extends Error {
  constructor(
    public readonly outcome: 'not_sent' | 'rejected' | 'indeterminate',
    public readonly code?:
      | typeof oxygenActiveLoanCode
      | typeof oxygenStatementRequiredCode
      | typeof oxygenStatementLinkSentCode
      | typeof oxygenInvalidOtpCode
      | typeof oxygenExistingBvnCode,
    public readonly diagnostic?: OxygenProviderDiagnostic
  ) {
    super('Oxygen request could not be confirmed');
  }
}
export type OxygenResponseMetadata = Pick<
  OxygenObservedResponse,
  'operation' | 'httpStatus' | 'requestId' | 'capture' | 'durationMs'
>;
export interface OxygenProvider {
  readonly environment?: OxygenEnvironment;
  responseMetadata?(): OxygenResponseMetadata | undefined;
  forCommand?: (
    worker: OxygenRuntimeRpc,
    workflowId: string,
    commandId: string
  ) => OxygenProvider;
  call(
    operation: OxygenProviderOperation,
    input: Record<string, unknown> | FormData
  ): Promise<unknown>;
}

/** Fixed deployment-selected origin and operation allowlist. No activation or settlement API. */
export function createOxygenProvider(deps: {
  token(): Promise<string>;
  environment: OxygenEnvironment;
  fetch: typeof fetch;
  redactionSecrets?: string[];
  observe?: (response: OxygenObservedResponse) => Promise<void>;
}): OxygenProvider {
  let lastResponse: OxygenResponseMetadata | undefined;
  const environment = deps.environment;
  if (environment !== 'staging' && environment !== 'production')
    throw new Error('Oxygen environment unavailable');
  return {
    environment,
    responseMetadata: () => lastResponse,
    async call(operation, input) {
      lastResponse = undefined;
      if (!Object.hasOwn(paths, operation))
        throw new Error('Unsupported Oxygen operation');
      const startedAt = Date.now();
      const budget = getOxygenCallBudget();
      const throwBudgetTimeout = () => {
        const diagnostic = oxygenDiagnostic(
          operation,
          'transport',
          'not_sent',
          startedAt
        );
        diagnostic.providerCode = 'timeout';
        throw new OxygenProviderFailure('not_sent', undefined, diagnostic);
      };
      if (isOxygenCallBudgetExhausted(budget, startedAt)) {
        throwBudgetTimeout();
      }
      let token: string;
      let tokenTimedOutOnBudget = false;
      try {
        token = await awaitOxygenTokenWithinBudget(
          deps.token(),
          budget,
          startedAt
        );
      } catch (failure) {
        if (failure instanceof OxygenBudgetTimeoutError) {
          tokenTimedOutOnBudget = true;
        }
        const isTimeout =
          tokenTimedOutOnBudget ||
          (failure instanceof OxygenTransportError &&
            failure.code === 'timeout');
        const diagnostic = oxygenDiagnostic(
          operation,
          isTimeout ? 'transport' : 'authentication',
          'not_sent',
          startedAt
        );
        if (tokenTimedOutOnBudget) {
          diagnostic.providerCode = 'timeout';
        }
        if (failure instanceof OxygenTransportError) {
          diagnostic.httpStatus = failure.status ?? null;
          diagnostic.providerCode = failure.code;
          diagnostic.providerMessage = failure.message;
        }
        throw new OxygenProviderFailure('not_sent', undefined, diagnostic);
      }
      if (isOxygenCallBudgetExhausted(budget, Date.now())) {
        throwBudgetTimeout();
      }
      let receivedResponse = false;
      let requestSignal: AbortSignal | null = null;
      try {
        requestSignal = createOxygenBudgetFetchSignal(
          budget,
          Date.now(),
          operation
        );
        if (!requestSignal) {
          throwBudgetTimeout();
        }
        const multipart = input instanceof FormData;
        const response = await deps.fetch(
          `${oxygenProviderOrigins[environment]}${paths[operation]}`,
          {
            method: operation === 'banks' ? 'GET' : 'POST',
            cache: 'no-store',
            redirect: 'error',
            signal: requestSignal,
            headers: {
              Authorization: `Bearer ${token}`,
              Accept: 'application/json',
              ...(!multipart ? { 'Content-Type': 'application/json' } : {}),
            },
            body:
              operation === 'banks'
                ? undefined
                : multipart
                  ? input
                  : JSON.stringify(input),
          }
        );
        receivedResponse = true;
        const observe = (
          capture: OxygenObservedResponse['capture'],
          body?: unknown,
          failure?: OxygenObservedResponse['failure'],
          eligibilityRawBytes?: Uint8Array
        ) => {
          lastResponse = {
            operation,
            httpStatus: response.status,
            requestId:
              response.headers.get('x-request-id') ??
              response.headers.get('request-id'),
            capture,
            durationMs: Date.now() - startedAt,
          };
          return deps.observe?.({
            ...lastResponse,
            body,
            ...(operation === 'eligibility' && eligibilityRawBytes
              ? { eligibilityRawBytes }
              : {}),
            ...(failure ? { failure } : {}),
          });
        };
        if (!response.ok) {
          let details: string[] = [];
          let eligibilityRawBytes: Uint8Array | undefined;
          const diagnostic = await readOxygenFailureDiagnostic(
            response,
            operation,
            input,
            [token, ...(deps.redactionSecrets ?? [])],
            startedAt,
            (captured) => {
              details = captured;
            },
            (captured) => {
              if (operation === 'eligibility') eligibilityRawBytes = captured;
            }
          );
          await observe(
            diagnostic.capture === 'parsed'
              ? 'parsed'
              : diagnostic.capture === 'non_json'
                ? 'non_json'
                : diagnostic.capture === 'oversized'
                  ? 'oversized'
                  : 'unavailable',
            undefined,
            {
              providerMessage: diagnostic.providerMessage,
              providerCode: diagnostic.providerCode,
              details,
            },
            eligibilityRawBytes
          );
          throw new OxygenProviderFailure(
            diagnostic.outcome,
            recognizeOxygenHttpRejectionCode(operation, diagnostic),
            diagnostic
          );
        }
        if (operation !== 'approve' || response.status !== 200)
          return await readBoundedOxygenJsonBody(response, observe);
        return await readBoundedOxygenJsonBody(
          response,
          async (capture, body) => {
            const rejection = readApprovalOtpRejection(body);
            if (!rejection) return observe(capture, body);
            const diagnostic = oxygenApprovalRejectionDiagnostic(
              response,
              rejection,
              input,
              [token, ...(deps.redactionSecrets ?? [])],
              startedAt
            );
            await observe(capture, undefined, {
              providerMessage: diagnostic.providerMessage,
              providerCode: diagnostic.providerCode,
              details: [],
            });
            throw new OxygenProviderFailure(
              'rejected',
              oxygenInvalidOtpCode,
              diagnostic
            );
          }
        );
      } catch (error) {
        if (error instanceof OxygenProviderFailure) throw error;
        const diagnostic = oxygenDiagnostic(
          operation,
          receivedResponse ? 'invalid_response' : 'transport',
          'indeterminate',
          startedAt
        );
        if (
          requestSignal?.aborted &&
          requestSignal.reason?.name === 'TimeoutError'
        )
          diagnostic.providerCode = 'timeout';
        throw new OxygenProviderFailure('indeterminate', undefined, diagnostic);
      }
    },
  };
}
