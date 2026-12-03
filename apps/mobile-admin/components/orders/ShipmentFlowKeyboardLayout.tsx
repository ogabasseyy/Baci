import BottomSheet, {
  BottomSheetFooter,
  type BottomSheetFooterProps,
  useBottomSheetTimingConfigs,
} from '@gorhom/bottom-sheet';
import { createContext, type ReactNode, useContext, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { KeyboardAwareModalContainer } from '@/components/ui/KeyboardAwareModalContainer';
import { SheetTextInput } from '@/components/ui/SheetTextInput';
import { RADIUS, SPACING } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import type { ShipmentFlowStep } from '@/lib/order-shipment';
import { ShipmentFlowFooterHeightContext } from './ShipmentFlowFooterHeightContext';
import { ShipmentFlowInputContext } from './ShipmentFlowInputContext';
import { styles } from './ShipmentFlowSheet.styles';

const SHEET_SNAP_POINTS = ['60%', '88%'];

const FooterContentContext = createContext<{
  footer: ReactNode;
  setHeight: (height: number) => void;
}>({ footer: null, setHeight: () => undefined });

function ShippingSheetFooter(props: BottomSheetFooterProps) {
  const { bottom } = useSafeAreaInsets();
  const { colors } = useTheme();
  const { footer, setHeight } = useContext(FooterContentContext);

  return (
    <BottomSheetFooter {...props} bottomInset={bottom}>
      <View
        onLayout={(event) => setHeight(event.nativeEvent.layout.height)}
        style={{
          backgroundColor: colors.card,
          paddingBottom: SPACING.xs,
          paddingHorizontal: SPACING.lg,
        }}
      >
        {footer}
      </View>
    </BottomSheetFooter>
  );
}

export function ShipmentFlowKeyboardLayout({
  backdrop,
  children,
  footer,
  isIos,
  step,
}: {
  backdrop: ReactNode;
  children: ReactNode;
  footer: ReactNode;
  isIos: boolean;
  step: ShipmentFlowStep;
}) {
  const insets = useSafeAreaInsets();
  const [footerHeight, setFooterHeight] = useState(0);
  const snapAnimation = useBottomSheetTimingConfigs({ duration: 240 });
  const { colors } = useTheme();

  if (isIos) {
    return (
      <GestureHandlerRootView style={styles.keyboardLayer}>
        <View style={StyleSheet.absoluteFill}>{backdrop}</View>
        <FooterContentContext.Provider
          value={{ footer, setHeight: setFooterHeight }}
        >
          <BottomSheet
            animateOnMount={false}
            animationConfigs={snapAnimation}
            backgroundStyle={{
              backgroundColor: colors.card,
              borderColor: colors.border,
              borderTopLeftRadius: RADIUS.xl,
              borderTopRightRadius: RADIUS.xl,
              borderWidth: StyleSheet.hairlineWidth,
            }}
            enableContentPanningGesture={step !== 'method'}
            enableHandlePanningGesture
            enableDynamicSizing={false}
            enableOverDrag={false}
            footerComponent={ShippingSheetFooter}
            handleIndicatorStyle={{ backgroundColor: colors.textMuted }}
            handleStyle={{ paddingBottom: SPACING.xs }}
            // Gorhom gives the compact sheet's pan gesture priority. The
            // Shipping list opens at the upper snap point so it can scroll.
            index={step === 'method' ? 1 : 0}
            snapPoints={SHEET_SNAP_POINTS}
            keyboardBehavior="interactive"
            keyboardBlurBehavior="restore"
            topInset={insets.top}
          >
            <ShipmentFlowInputContext.Provider value={SheetTextInput}>
              <ShipmentFlowFooterHeightContext.Provider value={footerHeight}>
                {children}
              </ShipmentFlowFooterHeightContext.Provider>
            </ShipmentFlowInputContext.Provider>
          </BottomSheet>
        </FooterContentContext.Provider>
      </GestureHandlerRootView>
    );
  }

  return (
    <KeyboardAwareModalContainer contentContainerStyle={styles.keyboardContent}>
      {backdrop}
      {children}
    </KeyboardAwareModalContainer>
  );
}
