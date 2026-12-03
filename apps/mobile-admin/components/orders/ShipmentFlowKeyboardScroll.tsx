import { BottomSheetScrollView } from '@gorhom/bottom-sheet';
import { type ReactNode, useContext } from 'react';
import { ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SPACING } from '@/constants/theme';
import type { ShipmentFlowStep } from '@/lib/order-shipment';
import { ShipmentFlowMeasurementsContext } from './ShipmentFlowMeasurementsContext';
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
  const measurements = useContext(ShipmentFlowMeasurementsContext);
  const footerSpace = bottom + (measurements?.footerHeight ?? 0);
  if (isIos && step === 'method') {
    return (
      <ScrollView
        automaticallyAdjustContentInsets={false}
        bounces={false}
        contentContainerStyle={{
          gap: SPACING.md,
          paddingBottom: footerSpace,
          paddingHorizontal: SPACING.lg,
        }}
        decelerationRate="fast"
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={(_, height) =>
          measurements?.setOptionsHeight(Math.max(0, height - footerSpace))
        }
        testID="shipment-options-scroll"
      >
        {children}
      </ScrollView>
    );
  }

  if (isIos) {
    return (
      <BottomSheetScrollView
        bounces={false}
        contentContainerStyle={{
          gap: SPACING.md,
          paddingBottom: bottom,
          paddingHorizontal: SPACING.lg,
        }}
        enableFooterMarginAdjustment
        keyboardDismissMode="interactive"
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
