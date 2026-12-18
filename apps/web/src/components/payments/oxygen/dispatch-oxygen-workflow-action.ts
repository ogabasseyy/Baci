import type { OxygenRuntimeAction } from '@/schemas/oxygen-runtime';
import {
  type OxygenRuntimeSnapshot,
  oxygenRuntimeSnapshotSchema,
} from '@/schemas/oxygen-runtime-view';
import {
  retireQueuedAddress,
  selectOxygenActionKey,
} from './oxygen-address-recovery';
import { isLegacyOfferRecoveryQueued } from './oxygen-legacy-offer-recovery-queued';
import { retireQueuedPhoneVerification } from './oxygen-phone-recovery';
import { decodeOxygenResponse as decode } from './oxygen-provider-response';
import { pendingReadRecovery } from './oxygen-read-recovery';
import { retireLegacyQueuedApproval } from './oxygen-retire-legacy-approval';
import { sendOxygenWorkflowAction } from './oxygen-workflow-action-request';

export interface OxygenLastActionKey {
  action: string;
  version: number;
  key: string;
}

export async function dispatchOxygenWorkflowAction({
  snapshot,
  command,
  lastKey,
  file,
}: {
  snapshot: OxygenRuntimeSnapshot;
  command: OxygenRuntimeAction;
  lastKey: OxygenLastActionKey | null;
  file?: File;
}): Promise<{
  result: OxygenRuntimeSnapshot;
  confirmed: boolean;
  nextLastKey: OxygenLastActionKey;
}> {
  const pending = snapshot.pending;
  const isLegacyRecovery = isLegacyOfferRecoveryQueued(snapshot);
  const key =
    command.action === 'refresh_eligibility' && isLegacyRecovery
      ? crypto.randomUUID()
      : selectOxygenActionKey(
          command.action,
          snapshot,
          lastKey,
          pendingReadRecovery(snapshot)
        );
  const nextLastKey: OxygenLastActionKey = {
    action: command.action,
    version: snapshot.version,
    key,
  };

  if (command.action === 'refresh_eligibility' && pending && isLegacyRecovery) {
    await retireLegacyQueuedApproval(snapshot);
  }
  if (command.action === 'submit_address' && pending) {
    await retireQueuedAddress(snapshot, command, file);
  }
  if (
    command.action === 'resend_customer_otp' &&
    pending?.action === 'validate_customer' &&
    pending.status === 'queued'
  ) {
    await retireQueuedPhoneVerification(
      snapshot.workflowId,
      snapshot.version,
      pending.idempotencyKey
    );
  }

  const payload = {
    workflowId: snapshot.workflowId,
    version: snapshot.version,
    idempotencyKey: key,
    command,
  };
  let body: string | FormData = JSON.stringify(payload);
  if (file) {
    if (file.size > 1_572_864) {
      throw new Error('Use a document smaller than 1.5 MB.');
    }
    const form = new FormData();
    form.set('payload', body);
    form.set('file', file);
    body = form;
  }

  const result = oxygenRuntimeSnapshotSchema.parse(
    await decode(await sendOxygenWorkflowAction(body, command.action))
  );
  const confirmed =
    result.workflowId === snapshot.workflowId &&
    result.version > snapshot.version &&
    !result.pending &&
    result.stage !== 'reconciliation_required' &&
    (command.action !== 'validate_customer' ||
      result.state.validated === true) &&
    (command.action !== 'approve_booking' ||
      (result.state?.booking?.status === 'APPROVED' &&
        result.state.bookingReference === snapshot.state?.bookingReference &&
        result.stage === 'payment_required'));

  return { result, confirmed, nextLastKey };
}
