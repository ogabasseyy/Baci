import {
  type OxygenRuntimeSnapshot,
  pendingReadRecovery,
} from '@baci/shared/oxygen';
import { Text } from 'react-native';
import type { OxygenWorkflowController } from '@/services/oxygen/workflow';
import { useOxygenColors } from './OxygenFormPrimitives';
import { oxygenRecoveryMode } from './oxygen-checkout-presentation';
import { OxygenAction } from './oxygen-presentation';

export function OxygenPendingRecovery({
  snapshot,
  controller,
  disabled,
  onRecoverBooking,
}: {
  snapshot: OxygenRuntimeSnapshot;
  controller: OxygenWorkflowController;
  disabled: boolean;
  onRecoverBooking: () => void;
}) {
  const colors = useOxygenColors();
  const mode = oxygenRecoveryMode(snapshot);
  return (
    <>
      <Text style={{ color: colors.textSecondary }}>
        Your previous request is saved. Check its status before continuing.
      </Text>
      <OxygenAction
        label={
          mode === 'address'
            ? 'Replace missing address proof'
            : mode === 'phone'
              ? 'Enter a new phone code'
              : mode === 'recover'
                ? 'Recover saved progress'
                : 'Check saved request status'
        }
        disabled={disabled}
        onPress={() => {
          if (mode === 'address') void controller.retireQueuedAddress();
          else if (mode === 'phone') void controller.retireQueuedPhone();
          else if (mode !== 'recover') void controller.refresh();
          else if (pendingReadRecovery(snapshot) === 'book') onRecoverBooking();
          else void controller.recover();
        }}
      />
    </>
  );
}
