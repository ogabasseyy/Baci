import { fireEvent, render, screen } from '@testing-library/react-native';
import { SantaButton } from './SantaButton';

it('keeps a pending letter action disabled until the savings check completes', () => {
  const onPress = jest.fn();
  const action = <SantaButton label="Write to Santa" onPress={onPress} />;
  const view = render(
    <SantaButton label="Write to Santa" disabled onPress={onPress} />
  );
  const button = () => screen.getByRole('button', { name: 'Write to Santa' });
  fireEvent.press(button());
  expect(onPress).not.toHaveBeenCalled();
  view.rerender(action);
  fireEvent.press(button());
  expect(onPress).toHaveBeenCalledTimes(1);
});
