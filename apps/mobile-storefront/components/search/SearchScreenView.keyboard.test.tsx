import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ComponentProps } from 'react';
import {
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  StyleSheet,
} from 'react-native';

const mockResultsEvents: {
  bottomSpace?: number;
  onScroll?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
} = {};

import Colors from '@/constants/Colors';
import type { Category, Product } from '@/types/product';
import SearchScreenView from './SearchScreenView';

const mockKeyboard = {
  isKeyboardVisible: false,
  keyboardTop: null as number | null,
  keyboardHeight: 0,
  dismissKeyboard: jest.fn(),
};
jest.mock('@/hooks/use-keyboard', () => ({ useKeyboard: () => mockKeyboard }));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: require('react-native').View,
  useSafeAreaInsets: () => ({ top: 59, bottom: 34, left: 0, right: 0 }),
}));
afterEach(() => {
  mockKeyboard.isKeyboardVisible = false;
  mockKeyboard.keyboardTop = null;
  mockKeyboard.keyboardHeight = 0;
});

jest.mock('./SearchScreenTopBar', () => ({
  SearchScreenTopBar: ({
    showComparison,
    onBack,
  }: {
    showComparison: boolean;
    onBack: () => void;
  }) => {
    const { Text, View, Pressable } = jest.requireActual(
      'react-native'
    ) as typeof import('react-native');
    return (
      <View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Go back"
          onPress={onBack}
        >
          <Text>Back</Text>
        </Pressable>
        <Text testID="comparison-navigation">
          {showComparison ? 'available' : 'hidden'}
        </Text>
      </View>
    );
  },
}));

jest.mock('./SearchResultsEmptyState', () => ({
  __esModule: true,
  default: () => null,
}));

jest.mock('./SearchResultsList', () => {
  const { Text, View } = jest.requireActual(
    'react-native'
  ) as typeof import('react-native');

  return {
    __esModule: true,
    default: function MockSearchResultsList({
      listError,
      bottomSpace,
      resultsKey,
      onScroll,
    }: {
      bottomSpace?: number;
      onScroll?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
      listError?: string | null;
      resultsKey?: string;
    }) {
      mockResultsEvents.onScroll = onScroll;
      mockResultsEvents.bottomSpace = bottomSpace;
      return (
        <View testID="mock-results-list">
          <Text>{listError ?? 'no-list-error'}</Text>
          <Text testID="mock-results-key">{resultsKey ?? 'no-key'}</Text>
        </View>
      );
    },
  };
});

const categories: Category[] = [
  { id: 'cat-1', name: 'Phones', slug: 'phones' },
];

function renderView(
  overrides: Partial<ComponentProps<typeof SearchScreenView>> = {}
) {
  const props: ComponentProps<typeof SearchScreenView> = {
    brandNames: [],
    categories,
    categoryNames: ['All', 'Phones'],
    colors: Colors.light,
    committedQuery: '',
    hasMore: false,
    hasSearchQuery: false,
    isLoading: false,
    isLoadingMore: false,
    isNextPageError: false,
    isOnline: true,
    isRetrying: false,
    maxPrice: 0,
    minPrice: 0,
    minRating: 0,
    onBack: jest.fn(),
    onCategoryPress: jest.fn(),
    onCategorySelect: jest.fn(),
    onClearQuery: jest.fn(),
    onEndReached: jest.fn(),
    onPriceChange: jest.fn(),
    onProductPress: jest.fn(),
    onQueryChange: jest.fn(),
    onRecentSearch: jest.fn(),
    onRetry: jest.fn(),
    onRetryNextPage: jest.fn(),
    onSelectBrand: jest.fn(),
    onSelectCondition: jest.fn(),
    onSelectRating: jest.fn(),
    onSubmitQuery: jest.fn(),
    onViewModeChange: jest.fn(),
    products: [],
    query: '',
    recentSearches: ['iPhone 15 Pro'],
    searchError: null,
    selectedBrand: 'All',
    selectedCategory: 'All',
    selectedCondition: 'All',
    totalCount: 0,
    viewMode: 'grid',
    ...overrides,
  };

  return { ...render(<SearchScreenView {...props} />), props };
}

it('places the bottom composer flush above the keyboard without subtracting the top inset', () => {
  mockKeyboard.isKeyboardVisible = true;
  mockKeyboard.keyboardTop = 500;
  mockKeyboard.keyboardHeight = 300;
  renderView();
  const dock = screen.getByTestId('keyboard-dock');
  expect(dock.props.offset.opened - mockKeyboard.keyboardHeight + 72).toBe(500);
  expect(screen.getByPlaceholderText('Search or ask a question…')).toBeTruthy();
});

it('keeps one back action at the top, separate from the keyboard search surface', () => {
  renderView();
  const back = screen.getByRole('button', { name: 'Go back' });
  const dock = screen.getByTestId('keyboard-dock-space');
  expect(screen.getAllByRole('button', { name: 'Go back' })).toHaveLength(1);
  let parent = back.parent;
  while (parent) {
    expect(parent).not.toBe(dock);
    parent = parent.parent;
  }
});

it('puts tappable suggestions inside the keyboard dock and applies one without an extra step', () => {
  mockKeyboard.isKeyboardVisible = true;
  mockKeyboard.keyboardTop = 500;
  mockKeyboard.keyboardHeight = 300;
  const apply = jest.fn();
  renderView({
    query: 'iphone',
    committedQuery: 'iphone',
    onApplyAssistance: apply,
    products: [
      { id: 'p1', price: 250000, condition: 'used' } as Product,
      { id: 'p2', price: 310000, condition: 'new' } as Product,
    ],
  });
  const suggestion = screen.getByRole('button', {
    name: 'Search suggestion: Used iphone',
  });
  const dock = screen.getByTestId('keyboard-dock-space');
  let parent = suggestion.parent;
  let inside = false;
  while (parent) {
    if (parent === dock) inside = true;
    parent = parent.parent;
  }
  expect(inside).toBe(true);
  expect(screen.queryByText('✦ Find for me')).toBeNull();
  fireEvent.press(suggestion);
  expect(apply).toHaveBeenCalledWith(
    expect.objectContaining({ query: 'iphone', filters: { condition: 'used' } })
  );
});
it('hides the suggestion row when the keyboard closes', () => {
  renderView({
    query: 'iphone',
    committedQuery: 'iphone',
    onApplyAssistance: jest.fn(),
    products: [
      { id: 'p1', price: 250000, condition: 'used' } as Product,
      { id: 'p2', price: 310000, condition: 'new' } as Product,
    ],
  });
  expect(screen.queryByTestId('search-suggestion-row')).toBeNull();
});

it('routes result scrolling to the toolbar and keeps filter sheets visible', () => {
  renderView({
    hasSearchQuery: true,
    query: 'iphone',
    committedQuery: 'iphone',
    refinements: { brands: [], sort: 'relevance' },
    onRefinementsChange: jest.fn(),
    products: [{ id: 'p1', name: 'iPhone', price: 100 } as Product],
  });
  const scroll = (y: number) =>
    act(() =>
      mockResultsEvents.onScroll?.({
        nativeEvent: {
          contentOffset: { y },
          contentSize: { height: 1000 },
          layoutMeasurement: { height: 500 },
        },
      } as NativeSyntheticEvent<NativeScrollEvent>)
    );
  const toolbarPointerEvents = () =>
    StyleSheet.flatten(
      screen.getByTestId('search-toolbar-reveal', {
        includeHiddenElements: true,
      }).props.style
    )?.pointerEvents;
  scroll(120);
  expect(toolbarPointerEvents()).toBe('none');
  scroll(80);
  expect(toolbarPointerEvents()).toBe('auto');
  fireEvent.press(screen.getByLabelText('Filters'));
  scroll(160);
  expect(toolbarPointerEvents()).toBe('auto');
  expect(screen.getByLabelText('Apply filters')).toBeTruthy();
});

it('keeps the final cards above an enlarged keyboard search surface', () => {
  mockKeyboard.isKeyboardVisible = true;
  mockKeyboard.keyboardHeight = 320;
  renderView({
    hasSearchQuery: true,
    query: 'iphone',
    committedQuery: 'iphone',
    products: [{ id: 'p1', name: 'Phone', price: 100 } as Product],
  });
  fireEvent(screen.getByTestId('keyboard-dock-surface'), 'layout', {
    nativeEvent: { layout: { height: 240 } },
  });
  expect(mockResultsEvents.bottomSpace).toBe(594);
});

it('leaves typing above the same dock and shows result filters after the keyboard closes', () => {
  mockKeyboard.isKeyboardVisible = true;
  mockKeyboard.keyboardTop = 500;
  mockKeyboard.keyboardHeight = 300;
  const view = renderView({
    hasSearchQuery: true,
    committedQuery: 'iphone',
    query: 'iphone 14',
    refinements: { brands: [], sort: 'relevance' },
    onRefinementsChange: jest.fn(),
  });
  expect(screen.getByLabelText('Searching catalog')).toBeTruthy();
  expect(
    screen.queryByTestId('search-toolbar-reveal', {
      includeHiddenElements: true,
    })
  ).toBeNull();
  expect(screen.getByDisplayValue('iphone 14')).toBeTruthy();

  mockKeyboard.isKeyboardVisible = false;
  view.rerender(
    <SearchScreenView {...view.props} committedQuery="iphone 14" />
  );
  expect(screen.getByLabelText('Filters')).toBeTruthy();
});
