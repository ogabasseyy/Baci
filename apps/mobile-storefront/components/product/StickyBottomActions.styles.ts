import { StyleSheet } from 'react-native';
import { RADIUS, SPACING } from '@/constants/Colors';

const EMPHASIS_BORDER_WIDTH = SPACING.xs / 2;

export const styles = StyleSheet.create({
  bottomBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    zIndex: 60,
    elevation: 60,
    paddingHorizontal: 20,
    paddingTop: SPACING.md,
    paddingBottom: SPACING.md,
    borderTopWidth: 1,
  },
  inlineBar: {
    width: '100%',
    paddingTop: SPACING.sm,
  },
  qtyController: {
    flex: 1.2,
    height: 56,
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: RADIUS.xl,
    borderWidth: EMPHASIS_BORDER_WIDTH,
  },
  qtyButton: {
    width: 50,
    height: '100%',
    justifyContent: 'center',
    alignItems: 'center',
    borderRightWidth: 1,
  },
  qtyButtonRight: {
    width: 50,
    height: '100%',
    justifyContent: 'center',
    alignItems: 'center',
    borderLeftWidth: 1,
  },
  qtyCenter: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  qtyLabel: {
    fontSize: 9,
    fontWeight: '600',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: -2,
  },
  qtyInput: {
    fontSize: 18,
    fontWeight: '800',
    textAlign: 'center',
    minWidth: 40,
    padding: 0,
    margin: 0,
  },
  viewCartBtn: {
    flex: 1,
    height: 56,
    borderRadius: RADIUS.xl,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  viewCartText: {
    fontSize: 16,
    fontWeight: '800',
  },
  addToCartBtn: {
    width: '100%',
    height: 54,
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
    flexDirection: 'row',
  },
  addToCartContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.sm,
  },
  addToCartBtnText: {
    fontSize: 16,
    fontWeight: '800',
  },
});
