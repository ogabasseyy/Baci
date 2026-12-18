import { StyleSheet } from 'react-native';

/**
 * Side padding of the results card. The finished-screen ad bleeds through
 * exactly this much, so the card and the ad share one number.
 */
export const QUIZ_RESULT_CARD_SIDE_PADDING = 20;

export function createQuizGameplayAdFooterStyles(colors: {
  background: string;
  border: string;
  card?: string;
  textSecondary: string;
}) {
  return StyleSheet.create({
    adFrame: {
      alignItems: 'center',
      justifyContent: 'center',
      minHeight: 72,
      width: '100%',
    },
    adFrameInline: {
      alignItems: 'center',
      borderRadius: 12,
      justifyContent: 'center',
      minHeight: 250,
      overflow: 'hidden',
      width: '100%',
    },
    // Frame the inline ad in a soft festive container while preserving at
    // least 300pt of usable width on 320pt phones (320 - 2pt border = 318pt).
    inline: {
      alignItems: 'center',
      alignSelf: 'stretch',
      backgroundColor: colors.card ?? 'rgba(255,248,240,0.10)',
      borderColor: colors.border,
      borderRadius: 18,
      borderWidth: 1,
      marginHorizontal: -QUIZ_RESULT_CARD_SIDE_PADDING,
      paddingBottom: 10,
      paddingHorizontal: 0,
      paddingTop: 10,
    },
    footer: {
      alignItems: 'center',
      backgroundColor: colors.background,
      borderTopColor: colors.border,
      borderTopWidth: StyleSheet.hairlineWidth,
      paddingHorizontal: 12,
      paddingTop: 16,
    },
    label: {
      alignSelf: 'center',
      color: colors.textSecondary,
      fontSize: 10,
      fontWeight: '700',
      letterSpacing: 1,
      marginBottom: 6,
      textTransform: 'uppercase',
    },
  });
}
