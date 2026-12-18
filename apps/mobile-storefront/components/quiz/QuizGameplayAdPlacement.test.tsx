import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Dimensions } from 'react-native';
import { trackQuizAdEvent } from '@/services/quiz-ad-analytics';
import { createQuizGameplayAdFooterStyles } from './QuizGameplayAdFooter.styles';
import { QuizGameplayAdPlacement } from './QuizGameplayAdPlacement';

jest.mock('react-native-google-mobile-ads', () => ({
  BannerAd: (props: object) => {
    const { View } = require('react-native') as typeof import('react-native');
    return <View {...props} testID="native-quiz-banner" />;
  },
  BannerAdSize: {
    LARGE_ANCHORED_ADAPTIVE_BANNER: 'large-anchored-adaptive-banner',
    MEDIUM_RECTANGLE: 'medium-rectangle',
  },
}));
jest.mock('@/services/quiz-ad-analytics', () => ({
  trackQuizAdEvent: jest.fn(),
}));

describe('QuizGameplayAdPlacement', () => {
  beforeEach(() => {
    jest.mocked(trackQuizAdEvent).mockClear();
  });

  it('renders the native banner inside the sponsored slot', () => {
    const styles = createQuizGameplayAdFooterStyles({
      background: '#000000',
      border: '#222222',
      textSecondary: '#aaaaaa',
    });

    render(
      <QuizGameplayAdPlacement
        bannerUnitId="ca-app-pub-3940256099942544/9214589741"
        styles={styles}
      />
    );

    expect(screen.getByText('Sponsored')).toBeTruthy();
    expect(screen.getByTestId('quiz-banner-slot')).toBeTruthy();
  });

  it('uses the large rectangle for the ad inside the finished screen', () => {
    const styles = createQuizGameplayAdFooterStyles({
      background: '#000000',
      border: '#222222',
      textSecondary: '#aaaaaa',
    });

    const view = render(
      <QuizGameplayAdPlacement
        bannerUnitId="ca-app-pub-3940256099942544/9214589741"
        layout="inline"
        styles={styles}
      />
    );

    expect(screen.getByTestId('quiz-results-ad')).toBeTruthy();
    expect(screen.queryByTestId('quiz-gameplay-ad-footer')).toBeNull();
    expect(JSON.stringify(view.toJSON())).toContain('medium-rectangle');
  });

  it.each([
    { layout: 'footer', placement: 'quiz_question_footer' },
    { layout: 'inline', placement: 'quiz_results_inline' },
  ] as const)('tracks native banner callbacks for the $layout layout', ({
    layout,
    placement,
  }) => {
    const styles = createQuizGameplayAdFooterStyles({
      background: '#000000',
      border: '#222222',
      textSecondary: '#aaaaaa',
    });

    render(
      <QuizGameplayAdPlacement
        bannerUnitId="ca-app-pub-3940256099942544/9214589741"
        layout={layout}
        styles={styles}
      />
    );
    const banner = screen.getByTestId('native-quiz-banner');
    fireEvent(banner, 'adImpression');
    fireEvent(banner, 'paid', { currency: 'NGN', precision: 1, value: 123 });
    fireEvent(banner, 'adFailedToLoad', { code: 'google/no-fill' });

    expect(trackQuizAdEvent).toHaveBeenCalledWith('quiz_ad_impression', {
      placement,
    });
    expect(trackQuizAdEvent).toHaveBeenCalledWith('quiz_ad_paid', {
      currency: 'NGN',
      placement,
      precision: '1',
      valueMicros: 123,
    });
    expect(trackQuizAdEvent).toHaveBeenCalledWith('quiz_ad_failed', {
      errorCode: 'google/no-fill',
      placement,
    });
  });

  it('leaves the fixed-size finished-screen ad out of a window too narrow for it', () => {
    const original = Dimensions.get('window');
    Dimensions.set({ window: { ...original, width: 280 } });
    const styles = createQuizGameplayAdFooterStyles({
      background: '#000000',
      border: '#222222',
      textSecondary: '#aaaaaa',
    });

    render(
      <QuizGameplayAdPlacement
        bannerUnitId="ca-app-pub-3940256099942544/9214589741"
        layout="inline"
        styles={styles}
      />
    );

    expect(screen.queryByTestId('quiz-results-ad')).toBeNull();
    act(() => Dimensions.set({ window: original }));
  });
});
