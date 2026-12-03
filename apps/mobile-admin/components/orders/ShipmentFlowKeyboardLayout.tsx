import BottomSheet, {
  BottomSheetFooter,
  type BottomSheetFooterProps,
  useBottomSheetTimingConfigs,
} from '@gorhom/bottom-sheet';
import { createContext, type ReactNode, useContext, useState } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { KeyboardAwareModalContainer } from '@/components/ui/KeyboardAwareModalContainer';
import { SheetTextInput } from '@/components/ui/SheetTextInput';
import { RADIUS, SPACING } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import type { ShipmentFlowStep } from '@/lib/order-shipment';
import { ShipmentFlowInputContext } from './ShipmentFlowInputContext';
import { ShipmentFlowMeasurementsContext } from './ShipmentFlowMeasurementsContext';
import { styles } from './ShipmentFlowSheet.styles';

const SHEET_SNAP_POINTS = ['60%', '88%'];
const OPTIONS_INITIAL_SNAP_POINTS = ['44%', '60%'];
const HANDLE_HEIGHT = 20;
const MAX_OPTIONS_HEIGHT_RATIO = 0.92;
const MIN_DRAG_RANGE = 48;

function getOptionsSnapPoints(availableHeight: number, heightToFit: number) {
  const expanded = Math.min(
    Math.ceil(heightToFit),
    Math.floor(availableHeight * MAX_OPTIONS_HEIGHT_RATIO)
  );
  const compact = Math.max(
    1,
    Math.min(Math.round(availableHeight * 0.6), expanded - MIN_DRAG_RANGE)
  );
  return [compact, expanded];
}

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
        testID="shipment-sheet-footer-content"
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
  const [headerHeight, setHeaderHeight] = useState(0);
  const [optionsHeight, setOptionsHeight] = useState(0);
  const { height } = useWindowDimensions();
  const availableHeight = height - insets.top;
  const optionsReady =
    headerHeight > 0 && optionsHeight > 0 && footerHeight > 0;
  const snapPoints =
    step !== 'method'
      ? SHEET_SNAP_POINTS
      : optionsReady && availableHeight > MIN_DRAG_RANGE
        ? getOptionsSnapPoints(
            availableHeight,
            HANDLE_HEIGHT +
              headerHeight +
              optionsHeight +
              footerHeight +
              insets.bottom
          )
        : OPTIONS_INITIAL_SNAP_POINTS;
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
            handleStyle={{
              height: HANDLE_HEIGHT,
              justifyContent: 'center',
              padding: 0,
            }}
            // Keep two ordered positions when options change size so Gorhom
            // can retain the active snap point as the waybill form expands.
            index={step === 'method' ? 1 : 0}
            snapPoints={snapPoints}
            keyboardBehavior="interactive"
            keyboardBlurBehavior="restore"
            topInset={insets.top}
          >
            <ShipmentFlowInputContext.Provider value={SheetTextInput}>
              <ShipmentFlowMeasurementsContext.Provider
                value={{ footerHeight, setHeaderHeight, setOptionsHeight }}
              >
                {children}
              </ShipmentFlowMeasurementsContext.Provider>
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
