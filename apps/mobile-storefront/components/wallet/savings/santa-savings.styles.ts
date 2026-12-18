import { StyleSheet } from 'react-native';
import { SANTA_SAVINGS_PALETTE } from '@/constants/santa-savings-palette';

export const santaStyles = StyleSheet.create({
  screen: { padding: 20, gap: 16 },
  banner: {
    alignItems: 'center',
    backgroundColor: SANTA_SAVINGS_PALETTE.background,
    borderRadius: 22,
    flexDirection: 'row',
    gap: 12,
    padding: 18,
  },
  bannerCopy: { flex: 1, gap: 6 },
  bannerTitle: {
    color: SANTA_SAVINGS_PALETTE.surface,
    fontSize: 21,
    fontWeight: '800',
  },
  bannerSubtitle: {
    color: SANTA_SAVINGS_PALETTE.subtitle,
    fontSize: 14,
    fontWeight: '600',
  },
  artwork: { width: 84, height: 84 },
  walletCard: {
    backgroundColor: SANTA_SAVINGS_PALETTE.background,
    borderRadius: 16,
    padding: 16,
    gap: 6,
    marginVertical: 8,
  },
  panel: { borderRadius: 18, padding: 16, gap: 12 },
  heading: { fontSize: 22, fontWeight: '800' },
  body: { fontSize: 16, lineHeight: 24 },
  amount: { fontSize: 26, fontWeight: '800' },
  actions: { gap: 8, flexDirection: 'row', flexWrap: 'wrap' },
  option: {
    borderRadius: 20,
    borderWidth: 1,
    paddingHorizontal: 13,
    paddingVertical: 8,
  },
  button: {
    backgroundColor: SANTA_SAVINGS_PALETTE.background,
    padding: 14,
    borderRadius: 12,
    alignItems: 'center',
  },
  buttonText: {
    color: SANTA_SAVINGS_PALETTE.surface,
    fontSize: 16,
    fontWeight: '700',
  },
  track: {
    backgroundColor: SANTA_SAVINGS_PALETTE.progressTrack,
    height: 10,
    borderRadius: 6,
    overflow: 'hidden',
  },
  progress: { height: 10, backgroundColor: SANTA_SAVINGS_PALETTE.highlight },
  note: { fontSize: 13, lineHeight: 18 },
});
