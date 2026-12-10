import Ionicons from '@react-native-vector-icons/ionicons';
import { router } from 'expo-router';
import { Pressable, Text, View } from 'react-native';
import type { createQuizStyles } from './QuizScreen.styles';

type QuizStyles = ReturnType<typeof createQuizStyles>;

interface QuizSponsorShopCtaProps {
  sponsorName?: string | null;
  sponsorProductSlug: string;
  styles: QuizStyles;
}

export function QuizSponsorShopCta({
  sponsorName = null,
  sponsorProductSlug,
  styles,
}: QuizSponsorShopCtaProps) {
  return (
    <Pressable
      accessibilityLabel={`Shop ${sponsorName ?? 'featured product'} on Ogabassey`}
      accessibilityRole="button"
      onPress={() => router.push(`/product/${sponsorProductSlug}` as never)}
      style={styles.primaryButton}
    >
      <View style={styles.standingsSyncRow}>
        <Ionicons
          color={styles.primaryButtonText.color}
          name="bag-handle-outline"
          size={18}
        />
        <Text style={styles.primaryButtonText}>
          Shop {sponsorName ?? 'featured device'} on Ogabassey
        </Text>
      </View>
    </Pressable>
  );
}
