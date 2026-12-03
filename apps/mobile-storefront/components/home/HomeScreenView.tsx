import { Stack } from 'expo-router';
import { useRef } from 'react';
import {
  type LayoutChangeEvent,
  StatusBar,
  StyleSheet,
  View,
} from 'react-native';
import Animated, {
  Extrapolation,
  interpolate,
  type ScrollHandlerProcessed,
  type SharedValue,
  useAnimatedStyle,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { OfflineNotice } from '@/components/OfflineNotice';
import { GadgetPattern } from '@/components/storefront/GadgetPattern';
import { Header } from '@/components/storefront/Header';
import { HomeServiceCards } from '@/components/storefront/HomeServiceCards';
import { SearchDropdown } from '@/components/storefront/SearchDropdown';
import { HeroSkeleton, ProductGridSkeleton } from '@/components/ui/Skeleton';
import { SnowEffect } from '@/components/ui/SnowEffect';
import { useColorScheme } from '@/components/useColorScheme';
import { ELITE_BACKDROP_HEIGHT } from '@/constants/layout';
import { CONFIG } from '@/lib/config';
import type { Block } from '@/types/blocks';
import { HomeFeedList } from './HomeFeedList';
import { homeScreenStyles as styles } from './home-screen.styles';
import { OgabasseyHomeIntro } from './OgabasseyHomeIntro';
import { useHomeNavigationBarStyle } from './useHomeNavigationBarStyle';

interface HomeScreenViewProps {
  backgroundColor: string;
  blackColor: string;
  blocks: Block[];
  contentBottomPadding: number;
  hasPageConfig: boolean;
  headerVisibility: SharedValue<number>;
  isConfigLoading: boolean;
  isElite: boolean;
  isError: boolean;
  isOnline: boolean;
  isScrolled: boolean;
  onCategorySelect: (id: string | null) => void;
  onHeaderLayout: (event: LayoutChangeEvent) => void;
  onListScroll: ScrollHandlerProcessed<Record<string, unknown>>;
  onRefresh: () => void;
  onSearch: () => void;
  onSearchCancel: () => void;
  onSearchQueryChange: (query: string) => void;
  onSearchSubmit: () => void;
  onSeeAllResults: (query: string) => void;
  primaryColor: string;
  primaryProductGridIndex: number;
  refreshing: boolean;
  resolvedHeaderHeight: number;
  searchQuery: string;
  searchVisible: boolean;
  showSearchMinLengthHint: boolean;
  showOgabasseyIntro?: boolean;
  selectedCategoryId: string | null;
  shouldRenderDecorations: boolean;
}

export function HomeScreenView({
  backgroundColor,
  blackColor,
  blocks,
  contentBottomPadding,
  hasPageConfig,
  headerVisibility,
  isConfigLoading,
  isElite,
  isError,
  isOnline,
  isScrolled,
  onCategorySelect,
  onHeaderLayout,
  onListScroll,
  onRefresh,
  onSearch,
  onSearchCancel,
  onSearchQueryChange,
  onSearchSubmit,
  onSeeAllResults,
  primaryColor,
  primaryProductGridIndex,
  refreshing,
  resolvedHeaderHeight,
  searchQuery,
  searchVisible,
  selectedCategoryId,
  shouldRenderDecorations,
  showOgabasseyIntro = false,
  showSearchMinLengthHint,
}: HomeScreenViewProps) {
  const nextDrop = CONFIG.MERCHANT_SLUG === 'ogabassey' && isElite;
  const searchFocusTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined
  );
  const colorScheme = useColorScheme();
  const { top } = useSafeAreaInsets();
  const barStyle =
    isElite || colorScheme === 'dark' ? 'light-content' : 'dark-content';
  const useWarmDarkSurface = nextDrop && colorScheme === 'dark';
  useHomeNavigationBarStyle(colorScheme, !isConfigLoading);

  const headerOverlayAnimatedStyle = useAnimatedStyle(() => {
    return {
      opacity: headerVisibility.value,
      transform: [
        {
          translateY: interpolate(
            headerVisibility.value,
            [0, 1],
            [-resolvedHeaderHeight, 0],
            Extrapolation.CLAMP
          ),
        },
      ],
    };
  });

  if (isConfigLoading) {
    return (
      <View style={[styles.container, { backgroundColor }]}>
        <StatusBar
          barStyle={colorScheme === 'dark' ? 'light-content' : 'dark-content'}
        />
        <Header
          showSearch
          useScallopedSearch={nextDrop}
          useWarmDarkSurface={useWarmDarkSurface}
        />
        {nextDrop && <HomeServiceCards placement="underSearch" />}
        <HeroSkeleton />
        <ProductGridSkeleton count={4} fullWidth={nextDrop} />
      </View>
    );
  }

  return (
    // Background lives on the root container (was a separate absoluteFill layer)
    // to cut one full-screen overdraw pass — meaningful on low-end Android GPUs.
    <View style={[styles.container, { backgroundColor }]}>
      <Stack.Screen options={{ headerShown: false, title: '' }} />
      {shouldRenderDecorations && <SnowEffect />}
      <StatusBar barStyle={barStyle} />

      {shouldRenderDecorations && !isElite && (
        <View style={[StyleSheet.absoluteFill, { overflow: 'hidden' }]}>
          <GadgetPattern
            colorScheme={colorScheme ?? 'light'}
            opacity={colorScheme === 'dark' ? 0.04 : 0.07}
            height={1500}
            color={colorScheme === 'dark' ? '#ffffff' : primaryColor}
          />
        </View>
      )}

      {isElite && !nextDrop && (
        <View
          style={[
            styles.eliteBackground,
            {
              backgroundColor: blackColor,
              height: ELITE_BACKDROP_HEIGHT,
            },
          ]}
        >
          <GadgetPattern
            colorScheme="dark"
            opacity={0.14}
            height={ELITE_BACKDROP_HEIGHT}
          />
        </View>
      )}

      <View
        style={[
          styles.headerOverlay,
          {
            pointerEvents: 'none',
            height: top,
            backgroundColor: isElite ? blackColor : backgroundColor,
            zIndex: 99,
          },
        ]}
      />
      <Animated.View
        style={[
          styles.headerOverlay,
          { zIndex: searchVisible ? 10000 : 100 },
          headerOverlayAnimatedStyle,
        ]}
      >
        <View onLayout={onHeaderLayout}>
          <Header
            showSearch={!showOgabasseyIntro || isScrolled || searchVisible}
            onSearchPress={onSearch}
            isSearchActive={searchVisible}
            searchFocusTimer={searchFocusTimer}
            searchQuery={searchQuery}
            onSearchQueryChange={onSearchQueryChange}
            onSearchSubmit={onSearchSubmit}
            onSearchCancel={onSearchCancel}
            isScrolled={isScrolled || nextDrop}
            useScallopedSearch={nextDrop}
            useWarmDarkSurface={useWarmDarkSurface}
          />

          {!isOnline && hasPageConfig && (
            <OfflineNotice
              variant="banner"
              showCachedDataNotice
              showRetry
              onRetry={onRefresh}
              isRetrying={refreshing}
            />
          )}

          {isError && isOnline && (
            <OfflineNotice
              variant="inline"
              message="Failed to load content"
              showRetry
              onRetry={onRefresh}
              isRetrying={refreshing}
            />
          )}
        </View>
      </Animated.View>

      <HomeFeedList
        blocks={blocks}
        nextDrop={nextDrop}
        intro={
          showOgabasseyIntro ? (
            <OgabasseyHomeIntro
              dark={colorScheme === 'dark'}
              onSearch={onSearch}
            />
          ) : null
        }
        primaryProductGridIndex={primaryProductGridIndex}
        selectedCategoryId={selectedCategoryId}
        onCategorySelect={onCategorySelect}
        onScroll={onListScroll}
        isSearchOpen={searchVisible}
        refreshing={refreshing}
        onRefresh={onRefresh}
        primaryColor={primaryColor}
        resolvedHeaderHeight={resolvedHeaderHeight}
        contentBottomPadding={contentBottomPadding}
        blockWrapperStyle={styles.blockWrapper}
      />
      <SearchDropdown
        isVisible={searchVisible}
        onClose={onSearchCancel}
        topOffset={resolvedHeaderHeight}
        query={searchQuery}
        onQueryChange={onSearchQueryChange}
        onSeeAllResults={onSeeAllResults}
        showMinLengthHint={showSearchMinLengthHint}
        hideInput={true}
        onProductSelectionStart={() => clearTimeout(searchFocusTimer.current)}
      />
    </View>
  );
}
