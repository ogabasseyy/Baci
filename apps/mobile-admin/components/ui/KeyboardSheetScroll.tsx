import { BottomSheetScrollView } from '@gorhom/bottom-sheet';
import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import {
  KeyboardAwareScrollView,
  useKeyboardState,
} from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SPACING } from '@/constants/theme';

export function KeyboardSheetScroll({
  children,
  footerHeight = 0,
  mode,
  onContentHeight,
}: {
  children: ReactNode;
  footerHeight?: number;
  mode: 'fit-content' | 'sheet' | 'native';
  onContentHeight?: (height: number) => void;
}) {
  const { bottom } = useSafeAreaInsets();
  const keyboardHeight = useKeyboardState((state) => state.height);
  if (mode === 'fit-content') {
    // Gorhom moves the viewport above the keyboard. The keyboard controller
    // uses extraKeyboardSpace for its spacer and bottomOffset for focus
    // clearance. Remove the duplicate spacer and keep the footer clearance.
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
        testID="keyboard-sheet-fit-scroll"
      >
        <View
          onLayout={(event) =>
            onContentHeight?.(event.nativeEvent.layout.height)
          }
          style={{ gap: SPACING.md }}
          testID="keyboard-sheet-content"
        >
          {children}
        </View>
      </KeyboardAwareScrollView>
    );
  }

  if (mode === 'sheet') {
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
    <ScrollView
      bounces={false}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
      style={styles.nativeContent}
    >
      {children}
    </ScrollView>
  );
}

const styles = StyleSheet.create({ nativeContent: { flexGrow: 0 } });
