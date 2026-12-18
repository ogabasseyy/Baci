import Ionicons from '@react-native-vector-icons/ionicons';
import { Image, type ImageSource } from 'expo-image';
import { type Href, useRouter } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSantaHoliday } from '@/hooks/use-santa-holiday';

const quizIllustration = require('@/assets/images/campaigns/superquiz.png');
const santaHead = require('@/assets/images/santa-head.png');
const savingsIllustration = require('@/assets/images/campaigns/santa-savings-illustration.webp');

export function HomeSantaBanners() {
  const { phase, showSavingsBanner } = useSantaHoliday();
  if (phase === 'off') return null;
  const wishesOpen = phase === 'wishes';

  return (
    <View style={styles.banners}>
      <SantaBanner
        title={wishesOpen ? 'Christmas Wishes' : 'Santa is Coming'}
        subtitle={
          wishesOpen ? 'Send your wish to Santa' : 'Wishes open 25 December'
        }
        href="/santa"
        artwork={santaHead}
      />
      {showSavingsBanner ? (
        <SantaBanner
          title="Santa Savings Challenge"
          subtitle="7–25 December 2026"
          href="/wallet/savings/santa"
          artwork={savingsIllustration}
          savings
        />
      ) : null}
      <SantaBanner
        title="Santa’s SuperQuiz"
        subtitle="Free to play • 18+ • See how to win"
        href="/quiz"
        artwork={quizIllustration}
        quiz
      />
    </View>
  );
}

function SantaBanner({
  title,
  subtitle,
  href,
  artwork,
  savings = false,
  quiz = false,
}: {
  title: string;
  subtitle: string;
  href: Href;
  artwork: ImageSource;
  savings?: boolean;
  quiz?: boolean;
}) {
  const router = useRouter();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}, ${subtitle}`}
      onPress={() => router.push(href)}
      style={[styles.banner, savings && styles.savings, quiz && styles.quiz]}
    >
      <Image
        accessible={false}
        source={artwork}
        style={[
          styles.artwork,
          savings && styles.savingsArt,
          !savings && !quiz && styles.santaArt,
        ]}
        contentFit="contain"
      />
      <View style={styles.copy}>
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.subtitle}>{subtitle}</Text>
      </View>
      <Ionicons name="arrow-forward" color="#ffffff" size={20} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  banners: { gap: 10, paddingHorizontal: 16, paddingVertical: 8 },
  banner: {
    alignItems: 'center',
    backgroundColor: '#164235',
    borderRadius: 18,
    flexDirection: 'row',
    gap: 12,
    minHeight: 80,
    padding: 12,
  },
  savings: { backgroundColor: '#7A1937' },
  quiz: { backgroundColor: '#20264F' },
  artwork: { width: 54, height: 54 },
  savingsArt: { borderRadius: 27 },
  santaArt: { transform: [{ scale: 1.47 }] },
  copy: { flex: 1, gap: 4 },
  title: { color: '#ffffff', fontSize: 18, fontWeight: '800' },
  subtitle: { color: '#f8edef', fontSize: 14, fontWeight: '500' },
});
