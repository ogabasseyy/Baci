import { fireEvent, render, screen } from '@testing-library/react-native';
import Colors from '@/constants/Colors';
import { SavingsContributionSection } from './SavingsContributionSection';
import { createStartSavingsController } from './start-savings-controller.test-support';

describe('SavingsContributionSection with PiggyVest off', () => {
  it('explains the fixed daily schedule on a Santa plan', () => {
    render(
      <SavingsContributionSection
        colors={Colors.light}
        controller={createStartSavingsController({
          santaTargetPercent: 80,
          frequency: 'weekly',
        })}
      />
    );
    expect(
      screen.getByText('Pick an amount you can save each day.')
    ).toBeOnTheScreen();
  });

  it('shows the timeline and filled head-start cards', () => {
    const controller = createStartSavingsController();
    render(
      <SavingsContributionSection
        colors={Colors.light}
        controller={controller}
      />
    );
    expect(screen.getByText('Your savings timeline')).toBeOnTheScreen();
    expect(
      screen.getByRole('radio', { name: 'Initial contribution No' })
    ).toBeSelected();
    fireEvent.press(
      screen.getByRole('radio', { name: 'Initial contribution Yes' })
    );
    expect(controller.setInitialContributionEnabled).toHaveBeenCalledWith(true);
  });

  describe('bugfix: ₦82,000,000 a day was accepted for a ₦250,000 phone', () => {
    it('warns as soon as the amount is more than the target', () => {
      render(
        <SavingsContributionSection
          colors={Colors.light}
          controller={createStartSavingsController({
            contributionAmount: '82000000',
            contributionValue: 82_000_000,
          })}
        />
      );
      expect(
        screen.getByText(/can’t be more than the phone’s price/)
      ).toBeOnTheScreen();
      expect(screen.queryByText('Your savings timeline')).toBeNull();
    });
  });

  describe('bugfix: a head start above the price hid Continue with no reason given', () => {
    it('says why when the head start is more than the phone’s price', () => {
      render(
        <SavingsContributionSection
          colors={Colors.light}
          controller={createStartSavingsController({
            initialContributionEnabled: true,
            initialContributionAmount: '300000',
            effectiveInitialContribution: 300_000,
          })}
        />
      );
      expect(
        screen.getByText('Your head start cannot be more than the plan target.')
      ).toBeOnTheScreen();
    });

    it('says nothing for a head start within the price', () => {
      render(
        <SavingsContributionSection
          colors={Colors.light}
          controller={createStartSavingsController({
            initialContributionEnabled: true,
            initialContributionAmount: '50000',
            effectiveInitialContribution: 50_000,
          })}
        />
      );
      expect(screen.queryByText(/head start cannot be more/)).toBeNull();
    });
  });

  describe('Santa lump-sum deposit and smart amount chips', () => {
    it('shows the exact Santa Naira target, quick chips, and Save at once toggle', () => {
      const controller = createStartSavingsController({
        santaTargetPercent: 80,
        targetValue: 1_370_000,
        startDate: '2026-12-11',
        maturityDate: '2026-12-25',
        contributionAmount: '',
        contributionValue: 0,
      });
      render(
        <SavingsContributionSection
          colors={Colors.light}
          controller={controller}
        />
      );

      expect(
        screen.getByText(/Target to unlock Santa letter:.*1,096,000.*\(80%\)/)
      ).toBeOnTheScreen();

      fireEvent.press(screen.getByRole('radio', { name: 'Save at once' }));
      expect(controller.setSavingsMode).toHaveBeenCalledWith(true);

      fireEvent.press(
        screen.getByRole('button', { name: /Set amount to .*73,100\/day/ })
      );
      expect(controller.setContributionAmount).toHaveBeenCalledWith('73100');
    });

    it('renders lump-sum input and 80% target chip when Save at once is active', () => {
      const controller = createStartSavingsController({
        santaTargetPercent: 80,
        isLumpSumMode: true,
        targetValue: 1_370_000,
        startDate: '2026-12-11',
        maturityDate: '2026-12-25',
        contributionAmount: '1000000',
        contributionValue: 1_000_000,
        initialContributionEnabled: true,
        initialContributionAmount: '1000000',
        effectiveInitialContribution: 1_000_000,
      });
      render(
        <SavingsContributionSection
          colors={Colors.light}
          controller={controller}
        />
      );

      expect(
        screen.getByLabelText('Lump sum deposit amount')
      ).toBeOnTheScreen();
      expect(screen.queryByText('Want to give it a head start?')).toBeNull();

      fireEvent.press(
        screen.getByRole('button', { name: /Set amount to 80% target/ })
      );
      expect(controller.setLumpSumAmount).toHaveBeenCalledWith('1096000');
    });
  });
});
