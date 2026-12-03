import BottomSheet from '@gorhom/bottom-sheet';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { KeyboardAwareModalContainer } from '@/components/ui/KeyboardAwareModalContainer';
import { SheetTextInput } from '@/components/ui/SheetTextInput';
import { RADIUS } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { ShipmentFlowInputContext } from './ShipmentFlowInputContext';
import { styles } from './ShipmentFlowSheet.styles';

const SHEET_SNAP_POINTS = ['84%'];

export function ShipmentFlowKeyboardLayout({
  backdrop,
  children,
  isIos,
}: {
  backdrop: ReactNode;
  children: ReactNode;
  isIos: boolean;
}) {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();

  if (isIos) {
    return (
      <GestureHandlerRootView style={styles.keyboardLayer}>
        <View style={StyleSheet.absoluteFill}>{backdrop}</View>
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
          handleComponent={null}
          keyboardBehavior="interactive"
          keyboardBlurBehavior="restore"
          snapPoints={SHEET_SNAP_POINTS}
          topInset={insets.top}
        >
          <ShipmentFlowInputContext.Provider value={SheetTextInput}>
            {children}
          </ShipmentFlowInputContext.Provider>
        </BottomSheet>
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
