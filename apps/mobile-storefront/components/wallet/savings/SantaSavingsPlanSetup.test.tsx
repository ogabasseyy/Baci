import { beforeEach, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { type SantaPlanSetup, useSantaSavings } from '@/lib/santa-savings';
import { SantaSavingsPlanSetup } from './SantaSavingsPlanSetup';

const mockReplace = jest.fn();
jest.mock('expo-router', () => {
  const { Text } =
    jest.requireActual<typeof import('react-native')>('react-native');
  return {
    Redirect: () => <Text>Return to the challenge</Text>,
    useRouter: () => ({ replace: mockReplace }),
  };
});
jest.mock('@/lib/santa-savings', () => ({
  useSantaSavings: jest.fn(),
}));
jest.mock('./LegacyStartSavingsScreen', () => {
  const { Text } =
    jest.requireActual<typeof import('react-native')>('react-native');
  return {
    LegacyStartSavingsScreen: ({ santa }: { santa: SantaPlanSetup }) => (
      <>
        <Text>Finish savings setup</Text>
        <Text>{santa.today}</Text>
        <Text>{santa.closesAt}</Text>
      </>
    ),
  };
});

const campaign = {
  phase: 'open',
  plan: null,
  today: '2026-12-07',
  deadline: '2026-12-25',
  closesAt: '2026-12-25T11:00:00Z',
  autoDebitEnabled: true,
} as const;

type CampaignQuery = ReturnType<typeof useSantaSavings>['campaign'];

function showCampaign(
  plan: object | null,
  today: string = campaign.today,
  query: Partial<CampaignQuery> = {}
) {
  jest.mocked(useSantaSavings).mockReturnValue({
    isAuthInitialized: true,
    userId: 'customer-1',
    campaign: { data: { ...campaign, plan, today }, isError: false, ...query },
  } as ReturnType<typeof useSantaSavings>);
}

beforeEach(() => showCampaign(null));

it.each([
  '15',
  null,
])('explains an invalid Santa target (%s) and lets the shopper return to the challenge', (target) => {
  mockReplace.mockClear();
  render(<SantaSavingsPlanSetup target={target} />);

  expect(screen.getByRole('alert')).toHaveTextContent(
    /invalid savings target/i
  );
  expect(screen.queryByText('Finish savings setup')).toBeNull();
  expect(mockReplace).not.toHaveBeenCalled();

  fireEvent.press(
    screen.getByRole('button', { name: 'Back to the challenge' })
  );
  expect(mockReplace).toHaveBeenCalledWith('/wallet/savings/santa');
});

it('waits for a persisted session before opening the selected target', () => {
  jest.mocked(useSantaSavings).mockReturnValue({
    isAuthInitialized: false,
    userId: undefined,
    campaign: { data: undefined, isError: false },
  } as ReturnType<typeof useSantaSavings>);

  const view = render(<SantaSavingsPlanSetup target="90" />);
  expect(screen.getByLabelText('Loading Santa plan')).toBeTruthy();
  expect(screen.queryByText('Return to the challenge')).toBeNull();

  showCampaign(null);
  view.rerender(<SantaSavingsPlanSetup target="90" />);
  expect(screen.getByText('Finish savings setup')).toBeTruthy();
});

it('watches the server day while setup is open by itself and uses the refreshed date', () => {
  const view = render(<SantaSavingsPlanSetup target="90" />);
  expect(useSantaSavings).toHaveBeenLastCalledWith(true);
  expect(screen.getByText('2026-12-07')).toBeTruthy();
  expect(screen.getByText(campaign.closesAt)).toBeOnTheScreen();

  showCampaign(null, '2026-12-08');
  view.rerender(<SantaSavingsPlanSetup target="90" />);
  expect(screen.getByText('2026-12-08')).toBeTruthy();
});

it('blocks setup after a failed refresh with cached open data until retry succeeds', () => {
  const refetch = jest.fn<CampaignQuery['refetch']>();
  const view = render(<SantaSavingsPlanSetup target="90" />);
  expect(screen.getByText('Finish savings setup')).toBeOnTheScreen();

  showCampaign(null, campaign.today, { isError: true, refetch });
  view.rerender(<SantaSavingsPlanSetup target="90" />);
  expect(screen.getByText('Could not load your Santa plan.')).toBeOnTheScreen();
  expect(screen.queryByText('Finish savings setup')).toBeNull();
  fireEvent.press(screen.getByRole('button', { name: 'Retry' }));
  expect(refetch).toHaveBeenCalledTimes(1);

  showCampaign(null, campaign.today, {
    isError: true,
    isFetching: true,
    refetch,
  });
  view.rerender(<SantaSavingsPlanSetup target="90" />);
  expect(screen.getByRole('button', { name: 'Retry' })).toBeDisabled();
  expect(screen.queryByText('Finish savings setup')).toBeNull();

  showCampaign(null, '2026-12-08');
  view.rerender(<SantaSavingsPlanSetup target="90" />);
  expect(screen.getByText('Finish savings setup')).toBeOnTheScreen();
  expect(screen.getByText('2026-12-08')).toBeOnTheScreen();
});

it('lets setup show its completion when a background refresh sees the new plan', () => {
  const view = render(<SantaSavingsPlanSetup target="90" />);
  expect(screen.getByText('Finish savings setup')).toBeTruthy();

  showCampaign({ goalId: 'new-plan' });
  view.rerender(<SantaSavingsPlanSetup target="90" />);
  expect(screen.getByText('Finish savings setup')).toBeTruthy();
});

it('returns a customer with an existing plan to their challenge on a fresh visit', () => {
  showCampaign({ goalId: 'existing-plan' });
  render(<SantaSavingsPlanSetup target="90" />);

  expect(screen.queryByText('Finish savings setup')).toBeNull();
});
