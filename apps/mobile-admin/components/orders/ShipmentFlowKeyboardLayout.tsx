import BottomSheet, {
  BottomSheetFooter,
  type BottomSheetFooterProps,
} from '@gorhom/bottom-sheet';
import { createContext, type ReactNode, useContext } from 'react';
import { StyleSheet, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { KeyboardAwareModalContainer } from '@/components/ui/KeyboardAwareModalContainer';
import { SheetTextInput } from '@/components/ui/SheetTextInput';
import { RADIUS, SPACING } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import type { ShipmentFlowStep } from '@/lib/order-shipment';
import { ShipmentFlowInputContext } from './ShipmentFlowInputContext';
import { styles } from './ShipmentFlowSheet.styles';

const SHEET_SNAP_POINTS: Record<ShipmentFlowStep, string[]> = {
  details: ['62%'],
  method: ['76%'],
  rider: ['62%'],
};

const FooterContentContext = createContext<ReactNode>(null);

function ShippingSheetFooter(props: BottomSheetFooterProps) {
  const { bottom } = useSafeAreaInsets();
  const { colors } = useTheme();
  const footer = useContext(FooterContentContext);

  return (
    <BottomSheetFooter {...props} bottomInset={bottom}>
      <View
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
  const { colors } = useTheme();

  if (isIos) {
    return (
      <GestureHandlerRootView style={styles.keyboardLayer}>
        <View style={StyleSheet.absoluteFill}>{backdrop}</View>
        <FooterContentContext.Provider value={footer}>
          <BottomSheet
            animateOnMount={false}
            backgroundStyle={{
              backgroundColor: colors.card,
              borderColor: colors.border,
              borderTopLeftRadius: RADIUS.xl,
              borderTopRightRadius: RADIUS.xl,
              borderWidth: StyleSheet.hairlineWidth,
            }}
            enableContentPanningGesture={false}
            enableDynamicSizing={false}
            footerComponent={ShippingSheetFooter}
            handleComponent={null}
            keyboardBehavior="interactive"
            keyboardBlurBehavior="restore"
            snapPoints={SHEET_SNAP_POINTS[step]}
            topInset={insets.top}
          >
            <ShipmentFlowInputContext.Provider value={SheetTextInput}>
              {children}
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
