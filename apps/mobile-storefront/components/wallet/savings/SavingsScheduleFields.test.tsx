import { describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import Colors from '@/constants/Colors';
import { SavingsScheduleFields } from './SavingsScheduleFields';
import type { StartSavingsController } from './start-savings-controller.types';

function createController(): StartSavingsController {
  return {
    frequency: 'daily',
    preferredDebitTime: '06:20',
    setFrequency: jest.fn(),
    setPreferredDebitTime: jest.fn(),
    setStartDate: jest.fn(),
    startDate: '2026-09-22',
  } as unknown as StartSavingsController;
}

describe('SavingsScheduleFields', () => {
  it('displays savings schedule values in user-facing formats', () => {
    render(
      <SavingsScheduleFields
        colors={Colors.light}
        controller={createController()}
      />
    );

    // The reminder time is 24-hour, like the Notifications quiet hours.
    expect(screen.getByText('06:20')).toBeOnTheScreen();
    expect(screen.getByText('Reminder time')).toBeOnTheScreen();
    expect(screen.getByText('22 September 2026')).toBeOnTheScreen();
  });

  it('browses months and discards an unconfirmed start date on cancel', () => {
    const controller = createController();
    render(
      <SavingsScheduleFields colors={Colors.light} controller={controller} />
    );

    fireEvent.press(screen.getByRole('button', { name: 'Savings start date' }));
    expect(
      screen.getByRole('header', { name: 'Choose a start date' })
    ).toBeOnTheScreen();
    expect(
      screen.getByRole('button', { name: '22 September 2026', selected: true })
    ).toBeOnTheScreen();
    fireEvent.press(screen.getByRole('button', { name: 'Next month' }));
    fireEvent.press(screen.getByRole('button', { name: '1 October 2026' }));
    fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    expect(controller.setStartDate).not.toHaveBeenCalled();

    fireEvent.press(screen.getByRole('button', { name: 'Savings start date' }));
    expect(
      screen.getByRole('button', { name: '22 September 2026', selected: true })
    ).toBeOnTheScreen();
  });
});
