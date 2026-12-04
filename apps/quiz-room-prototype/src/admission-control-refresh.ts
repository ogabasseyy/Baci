import type { QuizControlStateSnapshot } from './contracts';
import type { QuizControlStateStore } from './control-state';
import { isAdmissionSourceFresh } from './is-admission-source-fresh';

export class RoomAdmissionControlRefresh {
  private inFlight?: Promise<void>;
  private refreshAfter = 0;

  refresh(
    control: QuizControlStateStore,
    fetchSnapshot: () => Promise<Response>,
    nowMs = Date.now()
  ) {
    const {
      sourceConfirmedAtMs: confirmed,
      admissionAgeBlockedCustomerIds,
      admissionEmailRevisionByCustomer,
    } = control.getSnapshot();
    if (
      Array.isArray(admissionAgeBlockedCustomerIds) &&
      admissionEmailRevisionByCustomer &&
      isAdmissionSourceFresh(confirmed, nowMs, 30_000)
    )
      return;
    if (this.inFlight) return this.inFlight;
    if (nowMs < this.refreshAfter) return;
    this.refreshAfter = nowMs + 2000;
    this.inFlight = fetchSnapshot()
      .then(async (response) => {
        if (response.ok)
          control.applySnapshot(
            (await response.json()) as QuizControlStateSnapshot
          );
      })
      .finally(() => {
        this.inFlight = undefined;
      });
    return this.inFlight;
  }
}
