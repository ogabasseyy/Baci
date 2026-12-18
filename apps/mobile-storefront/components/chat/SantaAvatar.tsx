import { Image } from 'expo-image';

const SANTA_HEAD_SOURCE = require('../../assets/images/santa-head.png');

interface SantaAvatarProps {
  size: number;
  testID?: string;
}

/** The head occupies 68% of the original square SVG. Fill the slot without clipping the hat. */
export function SantaAvatar({ size, testID }: SantaAvatarProps) {
  return (
    <Image
      testID={testID}
      source={SANTA_HEAD_SOURCE}
      accessible={false}
      style={{
        width: size,
        height: size,
        transform: [{ scale: 1.47 }],
      }}
      contentFit="contain"
    />
  );
}
