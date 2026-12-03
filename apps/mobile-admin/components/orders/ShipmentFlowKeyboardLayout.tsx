import type { ReactNode } from 'react';
import { View } from 'react-native';
import { KeyboardAwareModalContainer } from '@/components/ui/KeyboardAwareModalContainer';
import { styles } from './ShipmentFlowSheet.styles';

export function ShipmentFlowKeyboardLayout({
  children,
  isIos,
}: {
  children: ReactNode;
  isIos: boolean;
}) {
  if (isIos) {
    return <View style={styles.keyboardLayer}>{children}</View>;
  }

  return (
    <KeyboardAwareModalContainer contentContainerStyle={styles.keyboardContent}>
      {children}
    </KeyboardAwareModalContainer>
  );
}
