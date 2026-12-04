import { expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { useSantaSavings } from '@/lib/santa-savings';
import { SantaSavingsScreen } from './SantaSavingsScreen';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }) }));
jest.mock('expo-image', () => ({ Image: () => null }));
jest.mock('@/components/ui/AppKeyboardAwareScrollView', () => ({
  __esModule: true,
  default: ({ children }: { children: import('react').ReactNode }) => children,
}));
jest.mock('./SantaSavingsLetter', () => {
  const { Text } =
    jest.requireActual<typeof import('react-native')>('react-native');
  return { SantaSavingsLetter: () => <Text>Writing a letter</Text> };
});
jest.mock('@/lib/santa-savings', () => ({
  SANTA_DATES: '7–25 December 2026',
  useSantaSavings: jest.fn(),
}));

function mockCampaign(data: object) {
  jest.mocked(useSantaSavings).mockReturnValue({
    campaign: { data },
    userId: 'qa-shopper',
    merchantSlug: 'ogabassey',
  } as ReturnType<typeof useSantaSavings>);
}

it('shows the scheduled opening and hides enrollment before the campaign', () => {
  mockCampaign({ phase: 'upcoming', deadline: '2026-12-25', plan: null });
  render(<SantaSavingsScreen />);
  expect(screen.getByText(/opens on 7 December/)).toBeTruthy();
  expect(screen.queryByText(/challenge runs through/)).toBeNull();
  expect(
    screen.queryByRole('button', { name: 'Choose your device' })
  ).toBeNull();
});

it.each([
  { deadline: '2026-12-25', display: '25 December 2026' },
  { deadline: '2027-01-03', display: '3 January 2027' },
])('keeps enrollment open through the server deadline $deadline, Lagos time', ({
  deadline,
  display,
}) => {
  mockCampaign({ phase: 'open', today: deadline, deadline, plan: null });
  render(<SantaSavingsScreen />);

  expect(screen.getByText('7–25 December 2026')).toBeOnTheScreen();
  expect(
    screen.getByText(`The challenge runs through ${display}, Lagos time.`)
  ).toBeOnTheScreen();
  expect(
    screen.getByRole('button', { name: 'Choose your device' })
  ).toBeOnTheScreen();
});

it('passes the selected target to the device picker during the campaign', () => {
  mockCampaign({ phase: 'open', plan: null });
  render(<SantaSavingsScreen />);
  fireEvent.press(screen.getByRole('button', { name: '95% savings target' }));
  fireEvent.press(screen.getByRole('button', { name: 'Choose your device' }));
  expect(mockPush).toHaveBeenCalledWith({
    pathname: '/wallet/savings/start',
    params: { santaTarget: '95' },
  });
});

it('does not invite a top-up for a letter that already received a verdict', () => {
  mockCampaign({
    phase: 'open',
    plan: {
      device: 'QA phone',
      saved: 950,
      target: 900,
      devicePrice: 1000,
      targetPercent: 90,
      decision: 'approved',
    },
  });
  render(<SantaSavingsScreen />);
  expect(screen.getByText(/letter was approved/)).toBeTruthy();
  expect(
    screen.queryByRole('button', { name: 'Open savings in Wallet' })
  ).toBeNull();
});

it('closes the draft when a refresh replaces the goal', () => {
  const plan = {
    goalId: 'original-goal',
    device: 'QA phone',
    saved: 950,
    target: 900,
    devicePrice: 1000,
    targetPercent: 90,
    canWrite: true,
  };
  mockCampaign({ phase: 'open', plan });
  const view = render(<SantaSavingsScreen />);
  fireEvent.press(screen.getByRole('button', { name: 'Write to Santa' }));
  expect(screen.getByText('Writing a letter')).toBeOnTheScreen();

  mockCampaign({
    phase: 'open',
    plan: { ...plan, goalId: 'replacement-goal' },
  });
  view.rerender(<SantaSavingsScreen />);

  expect(screen.queryByText('Writing a letter')).toBeNull();
});
