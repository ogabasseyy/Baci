import type { ReactNode } from 'react';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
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
    // The modal fills the screen. The controller follows the iOS keyboard
    // frame while the sheet's own scroll view absorbs the change in height.
    return (
      <KeyboardAvoidingView behavior="padding" style={styles.keyboardLayer}>
        {children}
      </KeyboardAvoidingView>
    );
  }

  return (
    <KeyboardAwareModalContainer contentContainerStyle={styles.keyboardContent}>
      {children}
    </KeyboardAwareModalContainer>
  );
}
