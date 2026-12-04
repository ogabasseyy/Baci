import { Image } from 'expo-image';

const SANTA_HEAD_SOURCE = require('../../assets/images/santa-head.jpg');

interface SantaAvatarProps {
  size: number;
  testID?: string;
}

/** Circular Santa avatar used across mobile storefront chat surfaces. */
export function SantaAvatar({ size, testID }: SantaAvatarProps) {
  return (
    <Image
      testID={testID}
      source={SANTA_HEAD_SOURCE}
      accessible={false}
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
      }}
      contentFit="cover"
    />
  );
}
