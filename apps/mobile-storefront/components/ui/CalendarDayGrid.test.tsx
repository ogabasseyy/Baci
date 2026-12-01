import { fireEvent, render, screen } from '@testing-library/react-native';
import Colors, { BRAND } from '@/constants/Colors';
import { CalendarDayGrid } from './CalendarDayGrid';

it('labels the selected day and blocks days above the checkout date limit', () => {
  const onDay = jest.fn();
  render(
    <CalendarDayGrid
      colors={{
        ...Colors.light,
        primary: BRAND.primary,
        primaryForeground: BRAND.onPrimary,
      }}
      year={2026}
      month={11}
      selection="2026-12-01"
      maximumDate={new Date(2026, 11, 2)}
      onDay={onDay}
    />
  );

  expect(
    screen.getByRole('button', { name: '1 December 2026', selected: true })
  ).toBeOnTheScreen();
  const disabledDay = screen.getByRole('button', { name: '3 December 2026' });
  expect(disabledDay).toBeDisabled();
  fireEvent.press(disabledDay);
  expect(onDay).not.toHaveBeenCalled();
  fireEvent.press(screen.getByRole('button', { name: '2 December 2026' }));
  expect(onDay).toHaveBeenCalledWith('2026-12-02');
});
