import { fireEvent, render, screen } from '@testing-library/react-native';
import Colors from '@/constants/Colors';
import { CalendarDateSheet } from './CalendarDateSheet';

it('navigates across years and commits the displayed date only on confirmation', () => {
  const onSelect = jest.fn();
  render(
    <CalendarDateSheet
      colors={Colors.light}
      initialDate={new Date(2026, 11, 31)}
      label="Start date"
      onClose={jest.fn()}
      onSelect={onSelect}
    />
  );

  fireEvent.press(screen.getByRole('button', { name: 'Next month' }));
  fireEvent.press(screen.getByRole('button', { name: '2 January 2027' }));
  expect(screen.getByText('Selected: 2 January 2027')).toBeOnTheScreen();
  expect(onSelect).not.toHaveBeenCalled();
  fireEvent.press(screen.getByRole('button', { name: 'Confirm start date' }));
  expect(onSelect).toHaveBeenCalledWith('2027-01-02');
});

it('stops navigation at the last month representable in YYYY-MM-DD', () => {
  render(
    <CalendarDateSheet
      colors={Colors.light}
      initialDate={new Date(9999, 10, 30)}
      label="Start date"
      onClose={jest.fn()}
      onSelect={jest.fn()}
    />
  );

  const nextMonth = () => screen.getByRole('button', { name: 'Next month' });
  expect(nextMonth()).toBeEnabled();
  fireEvent.press(nextMonth());
  expect(screen.getByText('December 9999')).toBeOnTheScreen();
  expect(nextMonth()).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Previous month' })).toBeEnabled();
});
