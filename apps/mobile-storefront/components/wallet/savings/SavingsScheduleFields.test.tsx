import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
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
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-09-20T23:30:00Z'));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('opens a stale date on today in Lagos and disables earlier dates', () => {
    const controller = { ...createController(), startDate: '2026-08-31' };
    render(
      <SavingsScheduleFields colors={Colors.light} controller={controller} />
    );

    fireEvent.press(screen.getByRole('button', { name: 'Savings start date' }));
    expect(
      screen.getByRole('button', { name: 'Previous month' })
    ).toBeDisabled();
    const yesterday = screen.getByRole('button', { name: '20 September 2026' });
    expect(yesterday).toBeDisabled();
    fireEvent.press(yesterday);
    fireEvent.press(screen.getByRole('button', { name: 'Confirm start date' }));
    expect(controller.setStartDate).toHaveBeenCalledWith('2026-09-21');
  });

  it('disables yesterday at Lagos midnight while the calendar is still open', () => {
    jest.setSystemTime(new Date('2026-09-20T22:59:45Z'));
    const controller = { ...createController(), startDate: '2026-09-20' };
    render(
      <SavingsScheduleFields colors={Colors.light} controller={controller} />
    );

    fireEvent.press(screen.getByRole('button', { name: 'Savings start date' }));
    const lastDay = () =>
      screen.getByRole('button', { name: '20 September 2026' });
    expect(lastDay()).toBeEnabled();

    act(() => {
      jest.advanceTimersByTime(15_000);
    });

    expect(lastDay()).toBeDisabled();
    expect(screen.getByText('Selected: 21 September 2026')).toBeOnTheScreen();
    expect(controller.setStartDate).not.toHaveBeenCalled();
  });

  it('asks for a fresh confirmation when the selected date passes at midnight', () => {
    jest.setSystemTime(new Date('2026-09-30T22:30:00Z'));
    const controller = { ...createController(), startDate: '2026-09-30' };
    render(
      <SavingsScheduleFields colors={Colors.light} controller={controller} />
    );

    fireEvent.press(screen.getByRole('button', { name: 'Savings start date' }));
    jest.setSystemTime(new Date('2026-09-30T23:30:00Z'));
    fireEvent.press(screen.getByRole('button', { name: 'Confirm start date' }));
    expect(controller.setStartDate).not.toHaveBeenCalled();
    expect(screen.getByText('Selected: 1 October 2026')).toBeOnTheScreen();
    expect(
      screen.getByRole('button', { name: 'Previous month' })
    ).toBeDisabled();

    fireEvent.press(screen.getByRole('button', { name: 'Confirm start date' }));
    expect(controller.setStartDate).toHaveBeenCalledWith('2026-10-01');
  });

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
