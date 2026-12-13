import { render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { SantaAvatar } from './SantaAvatar';

describe('SantaAvatar', () => {
  it.each([
    60, 40, 32,
  ])('renders an unclipped %ipx avatar with decorative accessibility and contain fit', (size) => {
    render(<SantaAvatar size={size} testID={`santa-avatar-${size}`} />);

    const avatar = screen.getByTestId(`santa-avatar-${size}`);
    expect(avatar).toHaveProp('accessible', false);
    expect(avatar).toHaveProp('contentFit', 'contain');
    expect(StyleSheet.flatten(avatar.props.style).borderRadius).toBeUndefined();
    expect(avatar.props.source).toBeTruthy();
    expect(StyleSheet.flatten(avatar.props.style)).toMatchObject({
      width: size,
      height: size,
      transform: [{ scale: 1.47 }],
    });
  });
});
