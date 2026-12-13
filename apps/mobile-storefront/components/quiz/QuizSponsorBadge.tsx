import { Image } from 'expo-image';
import { StyleSheet, Text, View } from 'react-native';
import { createSafeBoundedImageSource } from '@/lib/safe-bounded-image-source';
import { QUIZ_STAGE_COLORS } from './quiz-stage-colors';

const DEFAULT_SPONSOR_ACCENT = '#FF6900';

const SPONSOR_BRAND_OVERRIDES: ReadonlyArray<{
  accentColor: string;
  match: string;
  monogram: string;
}> = [{ accentColor: '#FF6900', match: 'xiaomi', monogram: 'mi' }];

function resolveSponsorBrand(
  sponsorName: string,
  explicitMonogram: string | null,
  explicitAccentColor: string | null
) {
  const normalized = sponsorName.toLowerCase();
  const matched = SPONSOR_BRAND_OVERRIDES.find((brand) =>
    normalized.includes(brand.match)
  );
  const monogram = (
    explicitMonogram ??
    matched?.monogram ??
    sponsorName.slice(0, 2).toUpperCase()
  ).trim();
  const accentColor =
    explicitAccentColor ?? matched?.accentColor ?? DEFAULT_SPONSOR_ACCENT;
  return { accentColor, monogram };
}

interface QuizSponsorBadgeProps {
  compact?: boolean;
  sponsorLogoUrl?: string | null;
  sponsorMonogram?: string | null;
  sponsorAccentColor?: string | null;
  sponsorName: string;
}

export function QuizSponsorBadge({
  compact = false,
  sponsorLogoUrl = null,
  sponsorMonogram = null,
  sponsorAccentColor = null,
  sponsorName,
}: QuizSponsorBadgeProps) {
  const colors = QUIZ_STAGE_COLORS;
  const { accentColor, monogram } = resolveSponsorBrand(
    sponsorName,
    sponsorMonogram,
    sponsorAccentColor
  );

  return (
    <View
      accessibilityLabel={`Quiz Sponsor: ${sponsorName}`}
      style={[
        styles.pill,
        compact ? styles.pillCompact : undefined,
        {
          backgroundColor: colors.card,
          borderColor: colors.border,
        },
      ]}
    >
      <Text style={[styles.prefix, { color: colors.textSecondary }]}>
        Quiz Sponsor
      </Text>
      <View style={[styles.divider, { backgroundColor: colors.border }]} />
      {sponsorLogoUrl ? (
        <Image
          accessibilityLabel={`${sponsorName} logo`}
          autoplay={false}
          cachePolicy="memory-disk"
          contentFit="contain"
          source={createSafeBoundedImageSource({
            height: 20,
            uri: sponsorLogoUrl,
            width: 20,
          })}
          style={styles.logoImage}
        />
      ) : (
        <View style={[styles.logoFallback, { backgroundColor: accentColor }]}>
          <Text style={styles.logoFallbackText}>{monogram}</Text>
        </View>
      )}
      <Text numberOfLines={1} style={[styles.name, { color: colors.text }]}>
        {sponsorName}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    alignItems: 'center',
    alignSelf: 'center',
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  pillCompact: {
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  prefix: {
    fontSize: 9.5,
    fontWeight: '700',
    letterSpacing: 0.4,
    textTransform: 'uppercase',
  },
  divider: {
    height: 10,
    width: 1,
  },
  logoImage: {
    borderRadius: 4,
    height: 15,
    width: 15,
  },
  logoFallback: {
    alignItems: 'center',
    borderRadius: 4,
    height: 15,
    justifyContent: 'center',
    paddingHorizontal: 3.5,
    minWidth: 15,
  },
  logoFallbackText: {
    color: '#FFFFFF',
    fontSize: 8.5,
    fontWeight: '900',
    letterSpacing: 0.2,
  },
  name: {
    fontSize: 11,
    fontWeight: '800',
  },
});
