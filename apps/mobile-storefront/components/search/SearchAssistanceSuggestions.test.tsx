import type { SearchAssistanceProposal } from '@baci/shared/lib';
import { fireEvent, render, screen } from '@testing-library/react-native';
import Colors from '@/constants/Colors';
import SearchAssistanceSuggestions from './SearchAssistanceSuggestions';

const proposal: SearchAssistanceProposal = {
  query: 'iphone',
  explanation: 'Try Apple phones',
  filters: { brands: ['Apple'] },
};

const props = {
  query: 'iphone',
  resultQuery: 'iphone',
  products: [],
  colors: Colors.light,
  onApply: jest.fn(),
  showCatalogSuggestions: false,
};

const assistance = {
  query: 'iphone',
  enabled: true,
  pending: false,
  ask: jest.fn(),
  dismiss: jest.fn(),
};

beforeEach(() => jest.clearAllMocks());

it('applies a streamed proposal only after an explicit tap', () => {
  render(
    <SearchAssistanceSuggestions
      {...props}
      assistance={{ ...assistance, proposal }}
    />
  );
  expect(props.onApply).not.toHaveBeenCalled();
  fireEvent.press(screen.getByText('Apply search suggestions'));
  expect(props.onApply).toHaveBeenCalledWith(proposal);
  expect(assistance.dismiss).toHaveBeenCalledTimes(1);
});

it('keeps a failed follow-up visible without replacing search', () => {
  render(
    <SearchAssistanceSuggestions
      {...props}
      assistance={{ ...assistance, error: 'Keep searching or try again.' }}
    />
  );
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Keep searching or try again.'
  );
});

it('shows the explanation but waits for a currency before offering to apply a price limit', () => {
  render(
    <SearchAssistanceSuggestions
      {...props}
      assistance={{
        ...assistance,
        proposal: { ...proposal, filters: { maxPrice: 300 } },
      }}
    />
  );
  expect(screen.getByText(proposal.explanation)).toBeTruthy();
  expect(screen.queryByLabelText('Apply search suggestions')).toBeNull();
});

it('keeps streamed feedback visible when the catalog suggestions hide', () => {
  const pending = {
    ...assistance,
    pending: true,
    status: 'Checking the catalog…',
  };
  const view = render(
    <SearchAssistanceSuggestions
      {...props}
      showCatalogSuggestions
      assistance={pending}
    />
  );
  expect(screen.getByText('Checking the catalog…')).toBeTruthy();
  view.rerender(
    <SearchAssistanceSuggestions {...props} assistance={pending} />
  );
  expect(screen.getByText('Checking the catalog…')).toBeTruthy();
  fireEvent.press(screen.getByRole('button', { name: 'Cancel follow-up' }));
  expect(assistance.dismiss).toHaveBeenCalledTimes(1);
  view.rerender(
    <SearchAssistanceSuggestions
      {...props}
      assistance={{ ...assistance, proposal }}
    />
  );
  expect(screen.getByText('Try Apple phones')).toBeTruthy();
  expect(screen.queryByText('Ask about this search')).toBeNull();
});

it.each([
  ' iphone ',
  'iPhone',
  'iphone?',
])('shows an explanation without applying the equivalent query %s', (query) => {
  render(
    <SearchAssistanceSuggestions
      {...props}
      query={query}
      assistance={{ ...assistance, proposal: { ...proposal, filters: {} } }}
    />
  );

  expect(screen.getByText(proposal.explanation)).toBeTruthy();
  expect(screen.queryByText('Apply search suggestions')).toBeNull();
});

it('suppresses Apply for a zero-budget proposal without other refinements', () => {
  render(
    <SearchAssistanceSuggestions
      {...props}
      currency="NGN"
      assistance={{
        ...assistance,
        proposal: { ...proposal, filters: { maxPrice: 0 } },
      }}
    />
  );

  expect(screen.getByText(proposal.explanation)).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Apply/ })).toBeNull();
});

it('withholds a budget when the storefront currency is malformed', () => {
  render(
    <SearchAssistanceSuggestions
      {...props}
      currency="not-a-currency"
      assistance={{
        ...assistance,
        proposal: { ...proposal, filters: { maxPrice: 300 } },
      }}
    />
  );
  expect(screen.getByText(proposal.explanation)).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Apply/ })).toBeNull();
});

it('strips an ignored non-positive maxPrice when applying other filters', () => {
  const onApply = jest.fn();
  const dismiss = jest.fn();
  render(
    <SearchAssistanceSuggestions
      {...props}
      currency={undefined}
      onApply={onApply}
      assistance={{
        ...assistance,
        dismiss,
        proposal: {
          ...proposal,
          filters: { brands: ['Apple'], maxPrice: 0 },
        },
      }}
    />
  );

  fireEvent.press(
    screen.getByRole('button', { name: 'Apply search suggestions' })
  );

  expect(onApply).toHaveBeenCalledWith({
    ...proposal,
    filters: { brands: ['Apple'] },
  });
  expect(dismiss).toHaveBeenCalledTimes(1);
});

it('strips an ignored non-positive minPrice symmetrically when applying other filters', () => {
  const onApply = jest.fn();
  const dismiss = jest.fn();
  render(
    <SearchAssistanceSuggestions
      {...props}
      currency={undefined}
      onApply={onApply}
      assistance={{
        ...assistance,
        dismiss,
        proposal: {
          ...proposal,
          filters: { brands: ['Apple'], minPrice: 0 },
        },
      }}
    />
  );

  fireEvent.press(
    screen.getByRole('button', { name: 'Apply search suggestions' })
  );

  expect(onApply).toHaveBeenCalledWith({
    ...proposal,
    filters: { brands: ['Apple'] },
  });
  expect(dismiss).toHaveBeenCalledTimes(1);
});
