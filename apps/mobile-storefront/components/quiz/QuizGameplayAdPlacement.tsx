import { Text, useWindowDimensions, View } from 'react-native';
import type { PaidEvent } from 'react-native-google-mobile-ads';
import { trackQuizAdEvent } from '@/services/quiz-ad-analytics';
import type { createQuizGameplayAdFooterStyles } from './QuizGameplayAdFooter.styles';

/** Width of the medium rectangle shown on the finished screen. */
export const QUIZ_INLINE_AD_WIDTH = 300;

function getAdErrorCode(error: Error): string {
  if ('code' in error && typeof error.code === 'string') return error.code;
  return 'unknown';
}

interface QuizGameplayAdPlacementProps {
  bannerUnitId: string;
  layout?: 'footer' | 'inline';
  styles: ReturnType<typeof createQuizGameplayAdFooterStyles>;
}

/**
 * The native module is required only after the ad hook has confirmed that an
 * active placement is available. Keeping that boundary here preserves dev
 * builds that do not include the Google Mobile Ads native module.
 */
export function QuizGameplayAdPlacement({
  bannerUnitId,
  layout = 'footer',
  styles,
}: QuizGameplayAdPlacementProps) {
  const inline = layout === 'inline';
  const placement = inline ? 'quiz_results_inline' : 'quiz_question_footer';
  const { width: windowWidth } = useWindowDimensions();
  // The finished-screen ad is a fixed-size rectangle. In a window narrower
  // than the ad (split screen) it would clip, so it is left out instead,
  // before the native ads module is touched.
  if (inline && windowWidth < QUIZ_INLINE_AD_WIDTH) return null;

  const { BannerAd, BannerAdSize } =
    require('react-native-google-mobile-ads') as typeof import('react-native-google-mobile-ads');

  const handlePaid = (event: PaidEvent) => {
    trackQuizAdEvent('quiz_ad_paid', {
      currency: event.currency,
      placement,
      precision: String(event.precision),
      valueMicros: event.value,
    });
  };

  return (
    <View
      accessibilityLabel="Sponsored advertisement"
      style={inline ? styles.inline : styles.footer}
      testID={inline ? 'quiz-results-ad' : 'quiz-gameplay-ad-footer'}
    >
      <Text style={styles.label}>Sponsored</Text>
      <View
        style={inline ? styles.adFrameInline : styles.adFrame}
        testID="quiz-banner-slot"
      >
        <BannerAd
          onAdFailedToLoad={(error) => {
            trackQuizAdEvent('quiz_ad_failed', {
              errorCode: getAdErrorCode(error),
              placement,
            });
          }}
          onAdImpression={() =>
            trackQuizAdEvent('quiz_ad_impression', { placement })
          }
          onPaid={handlePaid}
          size={
            inline
              ? BannerAdSize.MEDIUM_RECTANGLE
              : BannerAdSize.LARGE_ANCHORED_ADAPTIVE_BANNER
          }
          unitId={bannerUnitId}
        />
      </View>
    </View>
  );
}
