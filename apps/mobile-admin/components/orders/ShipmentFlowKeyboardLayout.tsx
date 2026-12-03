import BottomSheet, {
  BottomSheetFooter,
  type BottomSheetFooterProps,
  useBottomSheetTimingConfigs,
} from '@gorhom/bottom-sheet';
import { createContext, type ReactNode, useContext } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { KeyboardAwareModalContainer } from '@/components/ui/KeyboardAwareModalContainer';
import { SheetTextInput } from '@/components/ui/SheetTextInput';
import { RADIUS, SPACING } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { ShipmentFlowInputContext } from './ShipmentFlowInputContext';
import { styles } from './ShipmentFlowSheet.styles';

const MAX_SHEET_HEIGHT_RATIO = 0.82;
const EXPANDED_SNAP_POINT = ['100%'];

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
}: {
  backdrop: ReactNode;
  children: ReactNode;
  footer: ReactNode;
  isIos: boolean;
}) {
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const sheetPosition = useSharedValue(height);
  const availableHeight = height - insets.top;
  const scrollViewportStyle = useAnimatedStyle(() => {
    // Gorhom reserves the expanded height even when the sheet is compact.
    // Restrict scrolling to the part of the sheet that is actually visible.
    const visibleHeight = height - sheetPosition.get();
    return {
      maxHeight:
        visibleHeight > 0
          ? Math.min(availableHeight, visibleHeight)
          : availableHeight,
    };
  });
  const snapAnimation = useBottomSheetTimingConfigs({ duration: 240 });
  const { colors } = useTheme();

  if (isIos) {
    return (
      <GestureHandlerRootView style={styles.keyboardLayer}>
        <View style={StyleSheet.absoluteFill}>{backdrop}</View>
        <FooterContentContext.Provider value={footer}>
          <BottomSheet
            animateOnMount={false}
            animatedPosition={sheetPosition}
            animationConfigs={snapAnimation}
            backgroundStyle={{
              backgroundColor: colors.card,
              borderColor: colors.border,
              borderTopLeftRadius: RADIUS.xl,
              borderTopRightRadius: RADIUS.xl,
              borderWidth: StyleSheet.hairlineWidth,
            }}
            enableContentPanningGesture={false}
            enableHandlePanningGesture
            enableDynamicSizing
            enableOverDrag={false}
            footerComponent={ShippingSheetFooter}
            handleIndicatorStyle={{ backgroundColor: colors.textMuted }}
            handleStyle={{ paddingBottom: SPACING.xs }}
            snapPoints={EXPANDED_SNAP_POINT}
            keyboardBehavior="interactive"
            keyboardBlurBehavior="restore"
            maxDynamicContentSize={Math.max(
              1,
              availableHeight * MAX_SHEET_HEIGHT_RATIO
            )}
            topInset={insets.top}
          >
            <ShipmentFlowInputContext.Provider value={SheetTextInput}>
              <Animated.View
                style={[styles.keyboardLayer, scrollViewportStyle]}
                testID="shipment-scroll-viewport"
              >
                {children}
              </Animated.View>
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
