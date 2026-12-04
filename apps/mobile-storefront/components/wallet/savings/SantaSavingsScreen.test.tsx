import { expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ComponentProps } from 'react';
import { useSantaSavings } from '@/lib/santa-savings';
import type { SantaSavingsLetter } from './SantaSavingsLetter';
import { SantaSavingsScreen } from './SantaSavingsScreen';

const mockPush = jest.fn();
const mockLetterRefresh = jest.fn<(refresh: () => Promise<boolean>) => void>();
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }) }));
jest.mock('expo-image', () => ({ Image: () => null }));
jest.mock('@/components/ui/AppKeyboardAwareScrollView', () => ({
  __esModule: true,
  default: ({ children }: { children: import('react').ReactNode }) => children,
}));
jest.mock('./SantaSavingsLetter', () => {
  const { Text } =
    jest.requireActual<typeof import('react-native')>('react-native');
  return {
    SantaSavingsLetter: ({
      onRefresh,
    }: ComponentProps<typeof SantaSavingsLetter>) => {
      mockLetterRefresh(onRefresh);
      return <Text>Writing a letter</Text>;
    },
  };
});
jest.mock('@/lib/santa-savings', () => ({
  useSantaSavings: jest.fn(),
}));

function mockCampaign(data: object, refetch?: () => Promise<unknown>) {
  jest.mocked(useSantaSavings).mockReturnValue({
    campaign: { data, refetch },
    userId: 'qa-shopper',
    merchantSlug: 'ogabassey',
  } as ReturnType<typeof useSantaSavings>);
}

it.each([
  {
    opensOn: '2026-12-07',
    deadline: '2026-12-25',
    opening: '7 December 2026',
    range: '7–25 December 2026',
  },
  {
    opensOn: '2026-12-23',
    deadline: '2027-01-03',
    opening: '23 December 2026',
    range: '23 December 2026–3 January 2027',
  },
])('shows the server opening before enrollment $opensOn', ({
  opensOn,
  deadline,
  opening,
  range,
}) => {
  mockCampaign({ phase: 'upcoming', opensOn, deadline, plan: null });
  render(<SantaSavingsScreen />);
  expect(screen.getByText(range)).toBeOnTheScreen();
  expect(
    screen.getByText(`The challenge opens on ${opening}, Lagos time.`)
  ).toBeOnTheScreen();
  expect(screen.queryByText(/challenge runs through/)).toBeNull();
  expect(
    screen.queryByRole('button', { name: 'Choose your device' })
  ).toBeNull();
});

it('keeps enrollment open on the last day and explains the one-plan limit', () => {
  mockCampaign({
    phase: 'open',
    opensOn: '2026-12-07',
    today: '2026-12-25',
    deadline: '2026-12-25',
    plan: null,
  });
  render(<SantaSavingsScreen />);

  expect(screen.getByText('7–25 December 2026')).toBeOnTheScreen();
  expect(screen.queryByText(/challenge runs through/)).toBeNull();
  expect(screen.getByText(/One plan per customer/)).toBeOnTheScreen();
  expect(
    screen.getByRole('button', { name: 'Choose your device' })
  ).toBeOnTheScreen();
});

it('shows the last day alone for an older open campaign response', () => {
  mockCampaign({ phase: 'open', deadline: '2027-01-03', plan: null });
  render(<SantaSavingsScreen />);

  expect(screen.queryByText('7–25 December 2026')).toBeNull();
  expect(
    screen.getByText('The challenge runs through 3 January 2027, Lagos time.')
  ).toBeOnTheScreen();
});

it.each([
  { phase: 'upcoming', message: 'The challenge hasn’t opened yet.' },
  { phase: 'disabled', message: 'The challenge is unavailable.' },
])('does not guess campaign dates for $phase without an opening date', ({
  phase,
  message,
}) => {
  mockCampaign({ phase, plan: null });
  render(<SantaSavingsScreen />);
  expect(screen.getByText(message)).toBeOnTheScreen();
  expect(screen.queryByText('7–25 December 2026')).toBeNull();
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

const editablePlan = {
  goalId: 'original-goal',
  device: 'QA phone',
  saved: 950,
  target: 900,
  devicePrice: 1000,
  targetPercent: 90,
  canWrite: true,
};

it('uses only the refetched open, writable plan to authorize a retry', async () => {
  const refetch = jest.fn<() => Promise<unknown>>();
  mockCampaign({ phase: 'open', plan: editablePlan }, refetch);
  render(<SantaSavingsScreen />);
  fireEvent.press(screen.getByRole('button', { name: 'Write to Santa' }));
  const refresh = mockLetterRefresh.mock.lastCall?.[0];
  if (!refresh) throw new Error('The letter has no refresh callback');

  refetch.mockResolvedValueOnce({
    data: { phase: 'open', plan: editablePlan },
  });
  await expect(refresh()).resolves.toBe(true);
  expect(refetch).toHaveBeenLastCalledWith({
    cancelRefetch: true,
    throwOnError: true,
  });

  refetch.mockResolvedValueOnce({
    data: { phase: 'closed', plan: editablePlan },
  });
  await expect(refresh()).resolves.toBe(false);
  refetch.mockRejectedValueOnce(new Error('Offline'));
  await expect(refresh()).rejects.toThrow('Offline');
});

it('shows the original device and verified letter amount after the campaign closes', () => {
  const plan = {
    ...editablePlan,
    device: 'Original QA phone',
    saved: 1740,
    decision: 'approved',
    verifiedAmount: 950,
  };
  mockCampaign({ phase: 'closed', plan });
  const view = render(<SantaSavingsScreen />);

  expect(screen.getByText('Original QA phone')).toBeOnTheScreen();
  expect(screen.getByText(/letter was approved/)).toBeOnTheScreen();
  expect(screen.getByText(/₦950 verified/)).toBeOnTheScreen();
  expect(screen.queryByText(/₦1,740 saved/)).toBeNull();
  expect(screen.queryByLabelText('Savings progress')).toBeNull();

  mockCampaign({ phase: 'closed', plan: { ...plan, goalStatus: 'spent' } });
  view.rerender(<SantaSavingsScreen />);
  expect(
    screen.getByText(/savings in this plan have been used/)
  ).toBeOnTheScreen();
  expect(screen.getByText(/₦950 verified/)).toBeOnTheScreen();
  expect(screen.queryByRole('button')).toBeNull();
});

it('closes an open draft at the campaign deadline and keeps the deadline explanation', () => {
  mockCampaign({ phase: 'open', plan: editablePlan });
  const view = render(<SantaSavingsScreen />);
  expect(screen.getByLabelText('Savings progress')).toBeOnTheScreen();
  fireEvent.press(screen.getByRole('button', { name: 'Write to Santa' }));
  expect(screen.getByText('Writing a letter')).toBeOnTheScreen();

  mockCampaign({ phase: 'closed', plan: { ...editablePlan, canWrite: false } });
  view.rerender(<SantaSavingsScreen />);

  expect(screen.getByText('The letter deadline has passed.')).toBeOnTheScreen();
  expect(screen.queryByText('Writing a letter')).toBeNull();
  expect(screen.queryByText(/verified/)).toBeNull();
  expect(screen.queryByLabelText('Savings progress')).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
});

it.each([
  { goalStatus: 'active', decision: 'review', summary: /team for review/ },
  { goalStatus: 'paused', decision: null, summary: /deadline has passed/ },
  { goalStatus: 'completed', decision: null, summary: /deadline has passed/ },
])('opens the specific $goalStatus plan in Wallet after the campaign closes', ({
  goalStatus,
  decision,
  summary,
}) => {
  mockCampaign({
    phase: 'closed',
    plan: { ...editablePlan, goalStatus, decision, verifiedAmount: null },
  });
  render(<SantaSavingsScreen />);

  expect(screen.getByText(summary)).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Write to Santa' })).toBeNull();
  fireEvent.press(
    screen.getByRole('button', { name: 'Manage plan in Wallet' })
  );
  expect(mockPush).toHaveBeenLastCalledWith({
    pathname: '/wallet',
    params: { action: 'savings', savingsGoalId: editablePlan.goalId },
  });
});

it.each([
  { goalStatus: 'cancelled', status: /savings plan was cancelled/ },
  { goalStatus: 'spent', status: /savings in this plan have been used/ },
])('closes the draft and hides further actions when the plan is $goalStatus', ({
  goalStatus,
  status,
}) => {
  mockCampaign({
    phase: 'open',
    plan: { ...editablePlan, goalStatus: 'active' },
  });
  const view = render(<SantaSavingsScreen />);
  fireEvent.press(screen.getByRole('button', { name: 'Write to Santa' }));
  expect(screen.getByText('Writing a letter')).toBeOnTheScreen();

  mockCampaign({ phase: 'open', plan: { ...editablePlan, goalStatus } });
  view.rerender(<SantaSavingsScreen />);

  expect(screen.getByText(status)).toBeOnTheScreen();
  expect(screen.queryByText('Writing a letter')).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
});

it.each([
  { goalStatus: 'cancelled', decision: 'review', verdict: /team for review/ },
  { goalStatus: 'spent', decision: 'approved', verdict: /letter was approved/ },
])('shows the saved letter verdict when the plan is $goalStatus', ({
  goalStatus,
  decision,
  verdict,
}) => {
  mockCampaign({
    phase: 'open',
    plan: { ...editablePlan, goalStatus, decision },
  });
  render(<SantaSavingsScreen />);

  expect(screen.getByText(verdict)).toBeOnTheScreen();
  expect(screen.queryByRole('button')).toBeNull();
});

it('closes the draft when a refresh replaces the goal', () => {
  mockCampaign({ phase: 'open', plan: editablePlan });
  const view = render(<SantaSavingsScreen />);
  fireEvent.press(screen.getByRole('button', { name: 'Write to Santa' }));
  expect(screen.getByText('Writing a letter')).toBeOnTheScreen();

  mockCampaign({
    phase: 'open',
    plan: { ...editablePlan, goalId: 'replacement-goal' },
  });
  view.rerender(<SantaSavingsScreen />);

  expect(screen.queryByText('Writing a letter')).toBeNull();
});
