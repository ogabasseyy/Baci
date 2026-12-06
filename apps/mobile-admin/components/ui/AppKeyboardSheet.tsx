import BottomSheet, {
  BottomSheetFooter,
  type BottomSheetFooterProps,
  useBottomSheetTimingConfigs,
} from '@gorhom/bottom-sheet';
import { createContext, type ReactNode, useContext, useState } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardExtender } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { isRuntimePlatform } from '@/config/runtime-platform';
import { RADIUS, SPACING } from '@/constants/theme';
import { useKeyboardShown } from '@/hooks/useKeyboardShown';
import { useTheme } from '@/hooks/useTheme';
import { KeyboardAwareModalContainer } from './KeyboardAwareModalContainer';
import { KeyboardSheetInputContext } from './KeyboardSheetInputContext';
import { KeyboardSheetScroll } from './KeyboardSheetScroll';
import { SheetTextInput } from './SheetTextInput';

const DEFAULT_SNAP_POINTS = ['60%', '88%'];
const INITIAL_FIT_SNAP_POINTS = ['44%', '60%'];
const HANDLE_HEIGHT = 20;
const MAX_SHEET_HEIGHT_RATIO = 0.92;
const MIN_DRAG_RANGE = 48;

function getContentSnapPoints(availableHeight: number, heightToFit: number) {
  const expanded = Math.min(
    Math.ceil(heightToFit),
    Math.floor(availableHeight * MAX_SHEET_HEIGHT_RATIO)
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

function KeyboardSheetFooter(props: BottomSheetFooterProps) {
  const { bottom } = useSafeAreaInsets();
  const { colors } = useTheme();
  const { footer, setHeight } = useContext(FooterContentContext);

  return (
    <BottomSheetFooter {...props} bottomInset={bottom}>
      <View
        onLayout={(event) => setHeight(event.nativeEvent.layout.height)}
        testID="keyboard-sheet-footer-content"
        style={
          footer
            ? {
                backgroundColor: colors.card,
                paddingBottom: SPACING.xs,
                paddingHorizontal: SPACING.lg,
              }
            : undefined
        }
      >
        {footer}
      </View>
    </BottomSheetFooter>
  );
}

export function AppKeyboardSheet({
  backdrop,
  children,
  fitContent = false,
  footer,
  header,
  keyboardFooter,
  snapPoints: fixedSnapPoints = DEFAULT_SNAP_POINTS,
}: {
  backdrop: ReactNode;
  children: ReactNode;
  fitContent?: boolean;
  footer: ReactNode;
  header?: ReactNode;
  /** iOS-only KeyboardExtender slot for numeric keypads; on Android, KeyboardAwareModalContainer already lifts `footer` above the keyboard. */
  keyboardFooter?: ReactNode;
  snapPoints?: (string | number)[];
}) {
  const insets = useSafeAreaInsets();
  const [footerHeight, setFooterHeight] = useState(0);
  const [headerHeight, setHeaderHeight] = useState(0);
  const [contentHeight, setContentHeight] = useState(0);
  const { height } = useWindowDimensions();
  const availableHeight = height - insets.top;
  const measurementsReady =
    (!header || headerHeight > 0) &&
    contentHeight > 0 &&
    (!footer || footerHeight > 0);
  const keyboardShown = useKeyboardShown();
  const isKeyboardFooterActive = Boolean(keyboardFooter && keyboardShown);
  const activeFooterHeight = isKeyboardFooterActive ? 0 : footerHeight;
  const snapPoints = fitContent
    ? measurementsReady && availableHeight > MIN_DRAG_RANGE
      ? getContentSnapPoints(
          availableHeight,
          HANDLE_HEIGHT +
            headerHeight +
            contentHeight +
            activeFooterHeight +
            insets.bottom
        )
      : INITIAL_FIT_SNAP_POINTS
    : fixedSnapPoints;
  const snapAnimation = useBottomSheetTimingConfigs({ duration: 240 });
  const { colors } = useTheme();

  if (isRuntimePlatform('ios')) {
    return (
      <GestureHandlerRootView style={styles.contentLayer}>
        <View style={StyleSheet.absoluteFill}>{backdrop}</View>
        <FooterContentContext.Provider
          value={{
            footer: isKeyboardFooterActive ? null : footer,
            setHeight: setFooterHeight,
          }}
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
            enableContentPanningGesture={!fitContent}
            enableHandlePanningGesture
            enableDynamicSizing={false}
            enableOverDrag={false}
            footerComponent={KeyboardSheetFooter}
            handleIndicatorStyle={{ backgroundColor: colors.textMuted }}
            handleStyle={
              fitContent
                ? {
                    height: HANDLE_HEIGHT,
                    justifyContent: 'center',
                    padding: 0,
                  }
                : { paddingBottom: SPACING.xs }
            }
            // Keep two ordered positions as the form expands so Gorhom can
            // retain the active snap point.
            index={fitContent ? 1 : 0}
            snapPoints={snapPoints}
            keyboardBehavior="interactive"
            keyboardBlurBehavior="restore"
            topInset={insets.top}
          >
            <KeyboardSheetInputContext.Provider value={SheetTextInput}>
              <View style={styles.contentLayer}>
                {header ? (
                  <View
                    onLayout={(event) =>
                      setHeaderHeight(event.nativeEvent.layout.height)
                    }
                    style={styles.sheetHeader}
                    testID="keyboard-sheet-header"
                  >
                    {header}
                  </View>
                ) : null}
                <KeyboardSheetScroll
                  mode={fitContent ? 'fit-content' : 'sheet'}
                  footerHeight={activeFooterHeight}
                  onContentHeight={setContentHeight}
                >
                  {children}
                </KeyboardSheetScroll>
              </View>
            </KeyboardSheetInputContext.Provider>
          </BottomSheet>
        </FooterContentContext.Provider>
        {keyboardFooter ? (
          <KeyboardExtender enabled={keyboardShown}>
            <View
              style={{
                paddingBottom: SPACING.sm,
                paddingHorizontal: SPACING.lg,
              }}
            >
              {keyboardFooter}
            </View>
          </KeyboardExtender>
        ) : null}
      </GestureHandlerRootView>
    );
  }

  // Native inputs need the keyboard-aware modal on Android, without Gorhom.
  // Android already lifts `{footer}` (with the same primary action) above the
  // keyboard inside KeyboardAwareModalContainer; `keyboardFooter` is iOS-only.
  return (
    <KeyboardAwareModalContainer contentContainerStyle={styles.keyboardContent}>
      {backdrop}
      <View
        style={[
          styles.nativeSheet,
          {
            backgroundColor: colors.card,
            borderColor: colors.border,
            paddingBottom: Math.max(insets.bottom, 16),
          },
        ]}
      >
        {header}
        <KeyboardSheetScroll mode="native">{children}</KeyboardSheetScroll>
        {footer}
      </View>
    </KeyboardAwareModalContainer>
  );
}

const styles = StyleSheet.create({
  contentLayer: {
    flex: 1,
  },
  sheetHeader: {
    gap: SPACING.md,
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.lg,
    paddingBottom: SPACING.lg,
  },
  keyboardContent: {
    flexGrow: 1,
    justifyContent: 'flex-end',
    paddingBottom: 0,
  },
  nativeSheet: {
    borderTopLeftRadius: RADIUS.xl,
    borderTopRightRadius: RADIUS.xl,
    borderWidth: StyleSheet.hairlineWidth,
    gap: SPACING.md,
    maxHeight: '84%',
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.lg,
  },
});
