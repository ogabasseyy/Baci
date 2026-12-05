import { BottomSheetScrollView } from '@gorhom/bottom-sheet';
import { type ReactNode, useContext } from 'react';
import { ScrollView, View } from 'react-native';
import {
  KeyboardAwareScrollView,
  useKeyboardState,
} from 'react-native-keyboard-controller';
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
  const footerHeight = measurements?.footerHeight ?? 0;
  const keyboardHeight = useKeyboardState((state) => state.height);
  if (isIos && step === 'method') {
    // Gorhom moves the viewport above the keyboard. Limit the scroll range
    // to the cards and footer so the focused field stays in view.
    return (
      <KeyboardAwareScrollView
        automaticallyAdjustContentInsets={false}
        bottomOffset={footerHeight + SPACING.sm}
        bounces={false}
        contentContainerStyle={{
          paddingBottom:
            footerHeight + (keyboardHeight > 0 ? SPACING.sm : bottom),
          paddingHorizontal: SPACING.lg,
        }}
        decelerationRate="fast"
        extraKeyboardSpace={-keyboardHeight}
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        mode="layout"
        testID="shipment-options-scroll"
      >
        <View
          onLayout={(event) =>
            measurements?.setOptionsHeight(event.nativeEvent.layout.height)
          }
          style={{ gap: SPACING.md }}
          testID="shipment-sheet-options"
        >
          {children}
        </View>
      </KeyboardAwareScrollView>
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
