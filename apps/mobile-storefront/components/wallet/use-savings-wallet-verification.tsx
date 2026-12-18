import { useState } from 'react';
import { usePiggyvestCapabilityNow } from '@/hooks/use-piggyvest-capability-now';
import { isPiggyvestSetupBlocked } from '@/lib/piggyvest-primary-capability-cache';
import { PiggyvestWalletSetupPanel } from './PiggyvestWalletSetupPanel';
import type { WalletContentProps } from './wallet-content-props.types';

/** Only an explicit pending primary wallet without its account needs setup.
 * Leave transient errors, settled accounts and contribution recovery alone. */
export function useSavingsWalletVerification(
  props: WalletContentProps,
  primaryUnknown = false
) {
  const { activeSavingsGoal: goal, merchantId, customerId } = props;
  const verdict = usePiggyvestCapabilityNow(merchantId);
  const required =
    props.primarySetupRequired &&
    props.savingsPrimary &&
    !props.primaryUnreadable;
  const eligible =
    !isPiggyvestSetupBlocked(merchantId, verdict) &&
    !props.primaryReady &&
    props.fundingAccount?.provider !== 'piggyvest' &&
    !props.isAddingSavingsContribution &&
    !props.hasPendingSavingsContribution &&
    !props.isFundPending &&
    goal?.status === 'active' &&
    goal.source_mode === 'manual';
  const scope =
    eligible && merchantId && (required || primaryUnknown)
      ? JSON.stringify([merchantId, customerId, goal.id])
      : null;
  const [opened, setOpened] = useState<string | null>(null);
  const active =
    props.showSavingsProgress && scope !== null && opened === scope;
  if (opened !== null && !active) setOpened(null);
  return {
    open: required && scope ? () => setOpened(scope) : undefined,
    // Keep the goal pinned in the same sheet. A refreshed verified wallet
    // unmounts the form and resumes this goal's existing provisioning path.
    step:
      active && merchantId ? (
        <PiggyvestWalletSetupPanel
          key={scope}
          colors={props.colors}
          merchantId={merchantId}
          needsPhone={props.needsPhone}
          onSubmitPhone={props.onSubmitPhone}
          onRefresh={props.onRefresh}
          onClose={() => setOpened(null)}
        />
      ) : null,
  };
}
