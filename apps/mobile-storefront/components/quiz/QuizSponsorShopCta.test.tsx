import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';
import { createQuizStyles } from './QuizScreen.styles';
import { QuizSponsorShopCta } from './QuizSponsorShopCta';

jest.mock('expo-router', () => ({
  router: { push: jest.fn() },
}));

const styles = createQuizStyles({
  background: '#000',
  border: '#222',
  card: '#111',
  error: '#f00',
  muted: '#555',
  primary: '#f90',
  primaryLowOpacity: '#321',
  primaryForeground: '#000',
  success: '#0f8',
  text: '#fff',
  textSecondary: '#aaa',
  warning: '#fb0',
});

describe('QuizSponsorShopCta', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('links to the product page when sponsorProductSlug is set', () => {
    render(
      <QuizSponsorShopCta
        prizeName="Redmi Note 17 Pro Max 5G"
        sponsorName="REDMI"
        sponsorProductSlug="redmi-note-17-pro-max-5g"
        styles={styles}
      />
    );
    fireEvent.press(
      screen.getByRole('button', { name: 'Shop REDMI on Ogabassey' })
    );
    expect(router.push).toHaveBeenCalledWith(
      '/product/redmi-note-17-pro-max-5g'
    );
  });

  it('falls back to brand search when only sponsorName is set', () => {
    render(
      <QuizSponsorShopCta
        prizeName="Redmi Note 17 Pro Max 5G"
        sponsorName="REDMI"
        styles={styles}
      />
    );
    fireEvent.press(
      screen.getByRole('button', { name: 'Shop REDMI on Ogabassey' })
    );
    expect(router.push).toHaveBeenCalledWith('/search?q=REDMI');
  });

  it('falls back to prize search when no sponsor fields are set', () => {
    render(
      <QuizSponsorShopCta
        prizeName="Redmi Note 17 Pro Max 5G"
        styles={styles}
      />
    );
    fireEvent.press(
      screen.getByRole('button', {
        name: 'Shop Redmi Note 17 Pro Max 5G on Ogabassey',
      })
    );
    expect(router.push).toHaveBeenCalledWith(
      '/search?q=Redmi%20Note%2017%20Pro%20Max%205G'
    );
  });

  it('renders nothing when no sponsor or prize context exists', () => {
    const { toJSON } = render(<QuizSponsorShopCta styles={styles} />);
    expect(toJSON()).toBeNull();
  });
});
