import { fireEvent, render, screen } from '@testing-library/react-native';
import Colors from '@/constants/Colors';
import { SearchScreenComposer } from './SearchScreenComposer';

const mockAsk = jest.fn();
const mockDismiss = jest.fn();

jest.mock('@/hooks/use-search-assistance', () => ({
  useSearchAssistance: (query: string) => ({
    query,
    enabled: true,
    pending: false,
    ask: mockAsk,
    dismiss: mockDismiss,
  }),
}));

it('locks the term only on search submit and sends follow-ups without editing the catalogue query', () => {
  const onQueryChange = jest.fn();
  const onSubmitQuery = jest.fn();
  const onClearQuery = jest.fn();
  render(
    <SearchScreenComposer
      colors={Colors.light}
      committedQuery="iphone 14"
      query="iphone 14"
      onBack={jest.fn()}
      onClearQuery={onClearQuery}
      onQueryChange={onQueryChange}
      onSubmitQuery={onSubmitQuery}
      onApplyAssistance={jest.fn()}
      products={[]}
      showCatalogSuggestions={false}
    />
  );

  expect(screen.queryByLabelText('Edit search: iphone 14')).toBeNull();
  fireEvent(screen.getByLabelText('Search products'), 'blur');
  expect(screen.queryByLabelText('Edit search: iphone 14')).toBeNull();
  fireEvent(screen.getByLabelText('Search products'), 'submitEditing');
  expect(onSubmitQuery).toHaveBeenCalledTimes(1);
  expect(mockAsk).not.toHaveBeenCalled();

  fireEvent.changeText(
    screen.getByLabelText('Ask about these results'),
    'Under ₦600,000?'
  );
  fireEvent.press(screen.getByLabelText('Send follow-up'));
  expect(mockAsk).toHaveBeenCalledWith('Under ₦600,000?');
  expect(onQueryChange).not.toHaveBeenCalled();
  expect(onSubmitQuery).toHaveBeenCalledTimes(1);

  fireEvent.press(screen.getByLabelText('Edit search: iphone 14'));
  expect(screen.getByDisplayValue('iphone 14')).toBeTruthy();
  expect(mockDismiss).toHaveBeenCalledTimes(1);

  fireEvent(screen.getByLabelText('Search products'), 'submitEditing');
  fireEvent.press(screen.getByLabelText('Start a new search'));
  expect(onClearQuery).toHaveBeenCalledTimes(1);
});
