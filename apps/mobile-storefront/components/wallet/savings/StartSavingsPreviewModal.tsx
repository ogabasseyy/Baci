import { ScrollView, StyleSheet, useWindowDimensions } from 'react-native';
import { ModalSheet } from '@/components/ui/ModalSheet';
import { SPACING } from '@/constants/Colors';
import { StartSavingsDoneContent } from './StartSavingsDoneContent';
import { StartSavingsReviewContent } from './StartSavingsReviewContent';
import { StartSavingsTransferModal } from './StartSavingsTransferModal';
import { startSavingsStyles as styles } from './start-savings.styles';
import type { StartSavingsColors } from './start-savings.types';
import type { StartSavingsController } from './start-savings-controller.types';

type Props = {
  colors: StartSavingsColors;
  controller: StartSavingsController;
};

/** The sheet never grows past this share of the screen; the rest scrolls. */
export const REVIEW_SHEET_MAX_HEIGHT_RATIO = 0.85;

/**
 * Keep the native sheet mounted through review, transfer and success so iOS
 * never has to present a second modal while dismissing the first.
 */
export function StartSavingsPreviewModal({ colors, controller }: Props) {
  const { height } = useWindowDimensions();
  return (
    <ModalSheet
      visible={
        controller.showPreviewModal ||
        controller.showFundingModal ||
        controller.showTransferModal ||
        controller.showSuccessModal
      }
      animationType="slide"
      backdropStyle={styles.modalBackdrop}
      cardStyle={[styles.modalCard, { backgroundColor: colors.background }]}
    >
      {controller.showTransferModal && !controller.showSuccessModal ? (
        <StartSavingsTransferModal colors={colors} controller={controller} />
      ) : (
        <ScrollView
          testID="start-savings-review-scroll"
          style={{ maxHeight: height * REVIEW_SHEET_MAX_HEIGHT_RATIO }}
          contentContainerStyle={localStyles.content}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {controller.showSuccessModal ? (
            <StartSavingsDoneContent colors={colors} controller={controller} />
          ) : (
            <StartSavingsReviewContent
              colors={colors}
              controller={controller}
            />
          )}
        </ScrollView>
      )}
    </ModalSheet>
  );
}

const localStyles = StyleSheet.create({
  content: { gap: SPACING.sm },
});
