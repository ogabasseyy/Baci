import type { ReactNode } from 'react';
import { ScrollView } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { styles } from './ShipmentFlowSheet.styles';

export function ShipmentFlowKeyboardScroll({
  children,
  footer,
  isIos,
}: {
  children: ReactNode;
  footer: ReactNode;
  isIos: boolean;
}) {
  if (isIos) {
    // The keyboard changes the scroll insets, leaving the sheet frame in place.
    // The footer scrolls with the form so its actions remain reachable.
    return (
      <KeyboardAwareScrollView
        bottomOffset={16}
        bounces={false}
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        style={[styles.content, styles.shrinkingContent]}
      >
        {children}
        {footer}
      </KeyboardAwareScrollView>
    );
  }

  return (
    <>
      <ScrollView
        bounces={false}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        style={styles.content}
      >
        {children}
      </ScrollView>
      {footer}
    </>
  );
}
