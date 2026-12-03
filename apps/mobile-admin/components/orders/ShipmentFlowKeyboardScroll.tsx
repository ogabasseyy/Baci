import { BottomSheetScrollView } from '@gorhom/bottom-sheet';
import type { ReactNode } from 'react';
import { ScrollView } from 'react-native';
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
    return (
      <>
        <BottomSheetScrollView
          bounces={false}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {children}
        </BottomSheetScrollView>
        {footer}
      </>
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
