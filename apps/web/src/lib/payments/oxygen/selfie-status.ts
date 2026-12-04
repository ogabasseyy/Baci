import 'server-only';
import { oxygenKycSchema } from '@/schemas/oxygen-runtime';
import { oxygenRuntimeSnapshotSchema } from '@/schemas/oxygen-runtime-view';
import type { OxygenProvider } from './provider';
import { assertOxygenProviderEnvironment } from './provider-environment';
import {
  type OxygenRuntimeRpc,
  oxygenRuntimeRpc,
  readOxygenSnapshot,
} from './runtime-service';

/** Read only: never reconciles or retires an uncertain NIN command. */
export async function readOxygenSelfieStatus(
  user: OxygenRuntimeRpc,
  workerClient: () => Promise<OxygenRuntimeRpc>,
  provider: OxygenProvider,
  partnerReference: string,
  workflowId: string
) {
  const current = await readOxygenSnapshot(user, workflowId);
  if (
    !current.executionEnabled ||
    !current.state.validated ||
    !current.state.applicationReference ||
    current.state.bookingReference
  )
    throw new Error('Selfie unavailable');
  if (!current.state.selfieUrl) {
    assertOxygenProviderEnvironment(provider, current.environment);
    // The provider can confirm an existing selfie while replacing an expired
    // link. The journal saves that KYC result and clears the obsolete URL.
    if (current.state.kyc?.selfie_status === 'DONE')
      return { confirmed: true, checkedAt: new Date().toISOString() };
    throw new Error('Selfie unavailable');
  }
  const worker = await workerClient();
  const scoped = oxygenRuntimeSnapshotSchema.parse(
    await oxygenRuntimeRpc(worker, 'worker_status', workflowId)
  );
  if (
    !scoped.executionEnabled ||
    scoped.workflowId !== current.workflowId ||
    scoped.state.applicationReference !== current.state.applicationReference ||
    !scoped.state.applicationReference ||
    !scoped.state.validated ||
    scoped.state.bookingReference
  )
    throw new Error('Selfie unavailable');
  assertOxygenProviderEnvironment(provider, scoped.environment);
  const kyc = oxygenKycSchema.parse(
    await provider.call('kyc', {
      loan_request_reference: scoped.state.applicationReference,
      partner_reference: partnerReference,
    })
  );
  return {
    confirmed: kyc.selfie_status === 'DONE',
    checkedAt: new Date().toISOString(),
  };
}
