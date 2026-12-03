import { Text } from 'react-native';
import type { ThemeColors } from '@/constants/theme';
import { PaidOrderChangeAction } from './PaidOrderChangeAction';

interface Props {
  colors: ThemeColors;
  disabled: boolean;
  onCheck: () => void;
  onRetry: () => void;
}

export function PaidOrderChangePendingConfirmation({
  colors,
  disabled,
  onCheck,
  onRetry,
}: Props) {
  return (
    <>
      <Text style={{ color: colors.text }}>
        Check whether the change was saved before trying again.
      </Text>
      <PaidOrderChangeAction
        label="Check confirmation status"
        variant="primary"
        onPress={onCheck}
        disabled={disabled}
      />
      <PaidOrderChangeAction
        label="Retry the same confirmation"
        onPress={onRetry}
        disabled={disabled}
      />
    </>
  );
}
