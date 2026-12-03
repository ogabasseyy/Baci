import { BottomSheetScrollView } from '@gorhom/bottom-sheet';
import type { ReactNode } from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { ShipmentFlowStep } from '@/lib/order-shipment';
import { styles } from './ShipmentFlowSheet.styles';

export function ShipmentFlowKeyboardScroll({
  children,
  footer,
  isIos,
  step,
}: {
  children: ReactNode;
  footer: ReactNode;
  isIos: boolean;
  step: ShipmentFlowStep;
}) {
  const { bottom } = useSafeAreaInsets();
  const isDetails = step === 'details';

  if (isIos) {
    return (
      <BottomSheetScrollView
        alwaysBounceVertical={isDetails}
        bounces={isDetails}
        contentContainerStyle={
          isDetails
            ? StyleSheet.flatten([
                styles.keyboardSheet,
                { paddingBottom: bottom },
              ])
            : styles.keyboardSheet
        }
        enableFooterMarginAdjustment
        keyboardDismissMode={isDetails ? 'interactive' : 'on-drag'}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator
      >
        {children}
      </BottomSheetScrollView>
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
