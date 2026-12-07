import { describe, expect, it, jest } from '@jest/globals';
import { act, renderHook } from '@testing-library/react-native';
import Colors from '@/constants/Colors';
import { useProductDetailAnimations } from './use-product-detail-animations';

const HEADER_SOLID_SCROLL_RATIO = 0.8;

describe('useProductDetailAnimations', () => {
  it('flips isHeaderSolid via useAnimatedReaction + scheduleOnRN at 0.8 * headerHeight', async () => {
    const worklets = jest.requireMock('react-native-worklets') as {
      scheduleOnRN: (...args: unknown[]) => void;
    };
    const scheduleSpy = jest.spyOn(worklets, 'scheduleOnRN');

    const { result } = renderHook(() =>
      useProductDetailAnimations(Colors.light)
    );

    const threshold = result.current.headerHeight * HEADER_SOLID_SCROLL_RATIO;
    expect(result.current.isHeaderSolid).toBe(false);
    expect(scheduleSpy).not.toHaveBeenCalled();

    const triggerScroll = async (y: number) => {
      await act(async () => {
        (result.current.onScroll as (event: unknown) => void)({
          contentOffset: { y },
        });
        await Promise.resolve();
      });
    };

    await triggerScroll(threshold - 1);
    expect(result.current.isHeaderSolid).toBe(false);
    expect(scheduleSpy).not.toHaveBeenCalled();

    await triggerScroll(threshold);
    expect(result.current.isHeaderSolid).toBe(true);
    expect(scheduleSpy).toHaveBeenCalledWith(expect.any(Function), true);

    await triggerScroll(threshold + 40);
    expect(result.current.isHeaderSolid).toBe(true);
    expect(scheduleSpy).toHaveBeenCalledTimes(1);

    await triggerScroll(threshold - 1);
    expect(result.current.isHeaderSolid).toBe(false);
    expect(scheduleSpy).toHaveBeenLastCalledWith(expect.any(Function), false);

    scheduleSpy.mockRestore();
  });
});
