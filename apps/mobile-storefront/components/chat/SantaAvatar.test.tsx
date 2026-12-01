import { render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { SantaAvatar } from './SantaAvatar';

describe('SantaAvatar', () => {
  it.each([
    38, 28, 22,
  ])('renders a circular %ipx avatar with decorative accessibility and cover fit', (size) => {
    render(<SantaAvatar size={size} testID={`santa-avatar-${size}`} />);

    const avatar = screen.getByTestId(`santa-avatar-${size}`);
    expect(avatar).toHaveProp('accessible', false);
    expect(avatar).toHaveProp('contentFit', 'cover');
    expect(avatar.props.source).toBeTruthy();
    expect(StyleSheet.flatten(avatar.props.style)).toMatchObject({
      width: size,
      height: size,
      borderRadius: size / 2,
    });
  });
});
