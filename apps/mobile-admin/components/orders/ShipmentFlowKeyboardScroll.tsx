import { BottomSheetScrollView } from '@gorhom/bottom-sheet';
import type { ReactNode } from 'react';
import { ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SPACING } from '@/constants/theme';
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
  const { bottom } = useSafeAreaInsets();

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
