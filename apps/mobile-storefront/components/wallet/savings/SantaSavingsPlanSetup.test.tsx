import { beforeEach, expect, it, jest } from '@jest/globals';
import { render, screen } from '@testing-library/react-native';
import { useSantaSavings } from '@/lib/santa-savings';
import { SantaSavingsPlanSetup } from './SantaSavingsPlanSetup';

jest.mock('expo-router', () => ({ Redirect: () => null }));
jest.mock('@/lib/santa-savings', () => ({
  SANTA_TARGETS: [90],
  useSantaSavings: jest.fn(),
}));
jest.mock('./LegacyStartSavingsScreen', () => {
  const { Text } =
    jest.requireActual<typeof import('react-native')>('react-native');
  return { LegacyStartSavingsScreen: () => <Text>Finish savings setup</Text> };
});

const campaign = {
  phase: 'open',
  plan: null,
  today: '2026-12-07',
  deadline: '2026-12-25',
  autoDebitEnabled: true,
} as const;

function showCampaign(plan: object | null) {
  jest.mocked(useSantaSavings).mockReturnValue({
    userId: 'customer-1',
    campaign: { data: { ...campaign, plan }, isError: false },
  } as ReturnType<typeof useSantaSavings>);
}

beforeEach(() => showCampaign(null));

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
