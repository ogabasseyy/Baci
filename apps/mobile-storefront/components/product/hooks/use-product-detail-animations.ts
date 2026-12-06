import { useState } from 'react';
import { Dimensions } from 'react-native';
import {
  Extrapolate,
  interpolate,
  useAnimatedReaction,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import type Colors from '@/constants/Colors';

type ColorsScheme = (typeof Colors)['light'];

export function useProductDetailAnimations(colors: ColorsScheme) {
  const headerHeight = Dimensions.get('window').width;
  const scrollY = useSharedValue(0);
  const [isHeaderSolid, setIsHeaderSolid] = useState(false);

  useAnimatedReaction(
    () => scrollY.get() > headerHeight * 0.7,
    (solid, prev) => {
      if (solid !== prev) {
        scheduleOnRN(setIsHeaderSolid, solid);
      }
    },
    [headerHeight]
  );

  const onScroll = useAnimatedScrollHandler({
    onScroll: (event) => {
      scrollY.set(event.contentOffset.y);
    },
  });
  const imageAnimatedStyle = useAnimatedStyle(() => {
    const scale = interpolate(
      scrollY.get(),
      [-100, 0],
      [1.2, 1],
      Extrapolate.CLAMP
    );
    const translateY = interpolate(
      scrollY.get(),
      [0, headerHeight],
      [0, -headerHeight * 0.2],
      Extrapolate.CLAMP
    );
    return { transform: [{ scale }, { translateY }] };
  });
  const headerAnimatedStyle = useAnimatedStyle(() => ({
    backgroundColor: colors.card,
    opacity: interpolate(
      scrollY.get(),
      [headerHeight * 0.5, headerHeight * 0.8],
      [0, 1],
      Extrapolate.CLAMP
    ),
  }));
  const backButtonAnimatedStyle = useAnimatedStyle(() => ({
    backgroundColor:
      scrollY.get() > headerHeight * 0.7
        ? withTiming('transparent')
        : withTiming('rgba(0,0,0,0.3)'),
  }));

  return {
    backButtonAnimatedStyle,
    headerAnimatedStyle,
    headerHeight,
    imageAnimatedStyle,
    isHeaderSolid,
    onScroll,
  };
}
