import Ionicons from '@react-native-vector-icons/ionicons';
import { Pressable, Text, View } from 'react-native';
import { formatDateTimeDisplay } from '@/components/ui/format-date-time-display';
import { BRAND } from '@/constants/Colors';
import { formatNgnCurrency } from '@/lib/format-ngn-currency';
import { savingsPaceWords } from './savings-pace-words';
import { startSavingsStyles as styles } from './start-savings.styles';
import type { StartSavingsColors } from './start-savings.types';
import type { StartSavingsController } from './start-savings-controller.types';

type Props = {
  colors: StartSavingsColors;
  controller: StartSavingsController;
};

function savingsDoneMessage(controller: StartSavingsController): string {
  const headStart =
    controller.sourceMode === 'auto_debit'
      ? 0
      : controller.effectiveInitialContribution;
  const deposit = formatNgnCurrency(headStart);
  if (controller.isLumpSumMode) {
    if (headStart <= 0) {
      return 'Nothing has been taken yet. Add your deposit from your wallet.';
    }
    if (headStart >= controller.targetValue) {
      return `Your ${deposit} deposit covers the whole phone. Your plan is complete.`;
    }
    return `Your ${deposit} deposit is in. You can add more anytime from your wallet.`;
  }
  if (headStart > 0 && headStart >= controller.targetValue) {
    return `Your ${deposit} head start covers the whole phone. Your plan is complete.`;
  }
  const pace = `${formatNgnCurrency(controller.contributionValue)} ${savingsPaceWords(controller.frequency)}`;
  const startsOn = formatDateTimeDisplay(controller.startDate, 'date');
  if (controller.sourceMode === 'auto_debit') {
    return `Nothing has been taken yet. We’ll charge your saved card ${pace} from ${startsOn}.`;
  }
  if (headStart > 0) {
    return `Your ${deposit} head start is in. Next, save ${pace}.`;
  }
  return `Nothing has been taken yet. Save ${pace} from ${startsOn}, from your wallet.`;
}

/** Shows the plan's funding status once setup finishes. */
export function StartSavingsDoneContent({ colors, controller }: Props) {
  const setup =
    controller.needsWalletSetup &&
    controller.effectiveInitialContribution === 0;
  const action = setup ? 'Continue to wallet setup' : 'Go to wallet';
  return (
    <>
      <View style={styles.successIconWrap}>
        <Ionicons name="checkmark" size={28} color={BRAND.primary} />
      </View>
      <Text
        accessibilityRole="header"
        style={[styles.modalTitle, { color: colors.text, textAlign: 'center' }]}
      >
        {setup ? 'Plan created. Set up your wallet next' : 'Your plan is set'}
      </Text>
      <Text style={[styles.doneBody, { color: colors.textSecondary }]}>
        {savingsDoneMessage(controller)}
      </Text>
      {setup ? (
        <Text style={[styles.doneBody, { color: colors.textSecondary }]}>
          Verify your wallet with PiggyVest, then add money to make your first
          contribution.
        </Text>
      ) : controller.primaryWallet ? (
        <Text style={[styles.doneBody, { color: colors.textSecondary }]}>
          We’re getting it ready in your wallet. It usually takes about a
          minute.
        </Text>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={action}
        style={styles.primaryButton}
        onPress={controller.goToWallet}
      >
        <Text style={styles.primaryButtonText}>{action}</Text>
      </Pressable>
    </>
  );
}
