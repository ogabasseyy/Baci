import type { QuizControlStateSnapshot } from './contracts';
import { verifyInternalCoordinatorAuth } from './ticket';

interface ControlStateRouteDeps {
  secret: string | undefined;
  getCoordinator: (eventId: string) => {
    fetch: (url: string, init: RequestInit) => Promise<Response>;
  };
  readJsonBody: <T>(request: Request) => Promise<T>;
}

export async function routeAdminControlState(
  request: Request,
  path: string,
  deps: ControlStateRouteDeps
): Promise<Response | null> {
  if (request.method !== 'POST' || path !== '/api/quiz/admin/control-state')
    return null;

  verifyInternalCoordinatorAuth(
    request.headers.get('Authorization'),
    deps.secret
  );
  const { eventId, snapshot, retryArchiveActivation } =
    await deps.readJsonBody<{
      eventId: string;
      snapshot: QuizControlStateSnapshot;
      retryArchiveActivation?: boolean;
    }>(request);
  // The stores certifying these clocks own their values, including on a cold start.
  const {
    sourceConfirmedAtMs: _sourceConfirmation,
    admissionAgeBlockedCustomerIds: _admissionAgeBlocks,
    admissionEmailRevisionByCustomer: _admissionEmailRevisions,
    privacyRevision: _privacyRevision,
    ...authoritativeSnapshot
  } = snapshot;
  return deps
    .getCoordinator(eventId)
    .fetch('https://coord.internal/internal/control-state', {
      method: 'POST',
      body: JSON.stringify({
        eventId,
        snapshot: authoritativeSnapshot,
        retryArchiveActivation,
      }),
    });
}
