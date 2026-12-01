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
