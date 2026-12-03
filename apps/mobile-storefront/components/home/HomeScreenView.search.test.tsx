import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import type { SharedValue } from 'react-native-reanimated';
import type { Block } from '@/types/blocks';
import { HomeScreenView } from './HomeScreenView';

const mockSetNavigationBarStyle = jest.fn();
let mockColorScheme: 'dark' | 'light' = 'light';

jest.mock('expo-navigation-bar', () => ({
  setStyle: (...args: unknown[]) => mockSetNavigationBarStyle(...args),
}));

jest.mock('@/components/useColorScheme', () => ({
  useColorScheme: () => mockColorScheme,
}));

jest.mock('@/components/storefront/GadgetPattern', () => {
  const { Text } = jest.requireActual(
    'react-native'
  ) as typeof import('react-native');

  return {
    GadgetPattern: ({
      color,
      colorScheme,
    }: {
      color?: string;
      colorScheme?: string;
    }) => (
      <Text>{`Gadget pattern ${color ?? 'default'} ${colorScheme ?? 'system'}`}</Text>
    ),
  };
});

jest.mock('expo-router', () => ({
  Stack: {
    Screen: () => null,
  },
}));

jest.mock('./HomeFeedList', () => {
  const { Pressable, Text, View } = jest.requireActual(
    'react-native'
  ) as typeof import('react-native');

  return {
    HomeFeedList: ({
      blocks,
      intro,
      onRefresh,
    }: {
      blocks: Block[];
      intro?: ReactNode;
      onRefresh: () => void;
    }) => (
      <View testID="home-feed-list">
        {intro}
        {blocks.map((block) => (
          <View key={block.props.id}>
            <Text>{`Block ${block.type}`}</Text>
            {block.type === 'CategoryRail' ? <Text>Services</Text> : null}
          </View>
        ))}
        <Pressable testID="home-feed-refresh" onPress={onRefresh}>
          <Text>Refresh</Text>
        </Pressable>
      </View>
    ),
  };
});

jest.mock('@/components/storefront/Header', () => {
  const { Text } = jest.requireActual(
    'react-native'
  ) as typeof import('react-native');

  return {
    Header: ({
      onSearchPress,
      showSearch,
    }: {
      onSearchPress?: () => void;
      showSearch?: boolean;
    }) => (
      <>
        <Text onPress={onSearchPress}>Header</Text>
        {showSearch ? (
          <Text testID="header-search-row">Header search</Text>
        ) : null}
      </>
    ),
  };
});

jest.mock('@/components/storefront/SearchDropdown', () => {
  const { Text } = jest.requireActual(
    'react-native'
  ) as typeof import('react-native');

  return {
    SearchDropdown: ({
      isVisible,
      onClose,
      onSeeAllResults,
      query,
      showMinLengthHint,
    }: {
      isVisible: boolean;
      onClose: () => void;
      onSeeAllResults?: (query: string) => void;
      query?: string;
      showMinLengthHint?: boolean;
    }) =>
      isVisible ? (
        <>
          <Text onPress={onClose}>Search results</Text>
          <Text
            testID="mock-see-all-results"
            onPress={() => onSeeAllResults?.(query ?? '')}
          >
            Mock see all results
          </Text>
          {showMinLengthHint ? (
            <Text testID="mock-min-length-hint">Mock min length hint</Text>
          ) : null}
        </>
      ) : null,
  };
});

jest.mock('@/components/ui/SnowEffect', () => {
  const { Text } = jest.requireActual(
    'react-native'
  ) as typeof import('react-native');

  return {
    SnowEffect: () => <Text>Snow effect</Text>,
  };
});

const blocks: Block[] = [
  { type: 'CategoryRail', props: { id: 'categories' } },
  {
    type: 'ProductGrid',
    props: { id: 'products', title: 'Featured Products' },
  },
];

function createProps() {
  return {
    backgroundColor: '#ffffff',
    blackColor: '#000000',
    blocks,
    contentBottomPadding: 84,
    hasPageConfig: true,
    headerVisibility: { value: 1 } as unknown as SharedValue<number>,
    isConfigLoading: false,
    isElite: false,
    isError: false,
    isOnline: true,
    isScrolled: false,
    onCategorySelect: jest.fn(),
    onHeaderLayout: jest.fn(),
    onListScroll: jest.fn(),
    onRefresh: jest.fn(async () => undefined),
    onSearch: jest.fn(),
    onSearchCancel: jest.fn(),
    onSearchQueryChange: jest.fn(),
    onSearchSubmit: jest.fn(),
    onSeeAllResults: jest.fn(),
    primaryColor: '#0ea5e9',
    primaryProductGridIndex: 1,
    refreshing: false,
    resolvedHeaderHeight: 150,
    searchQuery: '',
    searchVisible: false,
    selectedCategoryId: null,
    shouldRenderDecorations: true,
    showSearchMinLengthHint: false,
  };
}

describe('HomeScreenView', () => {
  beforeEach(() => {
    mockSetNavigationBarStyle.mockClear();
    mockColorScheme = 'light';
  });

  it('delegates closing the visible search overlay', () => {
    const onSearchCancel = jest.fn();

    render(
      <HomeScreenView
        {...createProps()}
        onSearchCancel={onSearchCancel}
        searchVisible={true}
      />
    );

    fireEvent.press(screen.getByText('Search results'));

    expect(onSearchCancel).toHaveBeenCalledTimes(1);
  });
});

it('opens the existing search from the Ogabassey intro in light and dark mode', () => {
  for (const theme of ['light', 'dark'] as const) {
    mockColorScheme = theme;
    const props = createProps();
    const { unmount } = render(
      <HomeScreenView {...props} showOgabasseyIntro />
    );
    expect(screen.getByText('Small price tags.')).toBeTruthy();
    fireEvent.press(
      screen.getByRole('button', {
        name: 'Search smartphones, laptops and gadgets',
      })
    );
    expect(props.onSearch).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Block ProductGrid')).toBeTruthy();
    unmount();
  }
});

it('restores header search when the Ogabassey intro has scrolled away', () => {
  const props = createProps();
  const { rerender } = render(<HomeScreenView {...props} showOgabasseyIntro />);
  expect(screen.queryByTestId('header-search-row')).toBeNull();

  rerender(<HomeScreenView {...props} showOgabasseyIntro isScrolled />);
  expect(screen.getByTestId('header-search-row')).toBeTruthy();
});
