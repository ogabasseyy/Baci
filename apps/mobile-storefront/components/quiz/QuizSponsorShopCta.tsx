import Ionicons from '@react-native-vector-icons/ionicons';
import { router } from 'expo-router';
import { Pressable, Text, View } from 'react-native';
import type { createQuizStyles } from './QuizScreen.styles';

type QuizStyles = ReturnType<typeof createQuizStyles>;

interface QuizSponsorShopCtaProps {
  prizeName?: string | null;
  sponsorName?: string | null;
  sponsorProductSlug?: string | null;
  styles: QuizStyles;
}

function resolveShopTarget(props: {
  prizeName?: string | null;
  sponsorName?: string | null;
  sponsorProductSlug?: string | null;
}): { href: string; label: string } | null {
  const slug = props.sponsorProductSlug?.trim();
  const sponsor = props.sponsorName?.trim();
  const prize = props.prizeName?.trim();

  if (slug) {
    return {
      href: `/product/${encodeURIComponent(slug)}`,
      label: `Shop ${sponsor || prize || 'featured device'} on Ogabassey`,
    };
  }
  if (sponsor) {
    return {
      href: `/search?q=${encodeURIComponent(sponsor)}`,
      label: `Shop ${sponsor} on Ogabassey`,
    };
  }
  if (prize) {
    return {
      href: `/search?q=${encodeURIComponent(prize)}`,
      label: `Shop ${prize} on Ogabassey`,
    };
  }
  return null;
}

export function QuizSponsorShopCta({
  prizeName = null,
  sponsorName = null,
  sponsorProductSlug = null,
  styles,
}: QuizSponsorShopCtaProps) {
  const target = resolveShopTarget({
    prizeName,
    sponsorName,
    sponsorProductSlug,
  });
  if (!target) return null;

  return (
    <Pressable
      accessibilityLabel={target.label}
      accessibilityRole="button"
      onPress={() => router.push(target.href as never)}
      style={styles.primaryButton}
    >
      <View style={styles.standingsSyncRow}>
        <Ionicons
          color={styles.primaryButtonText.color}
          name="bag-handle-outline"
          size={18}
        />
        <Text style={styles.primaryButtonText}>{target.label}</Text>
      </View>
    </Pressable>
  );
}
