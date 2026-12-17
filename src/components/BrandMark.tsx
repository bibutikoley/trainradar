import { Image, type ImageStyle, type StyleProp } from 'react-native';

const ICON = require('../../assets/icon.png');

export function BrandMark({ size = 34, style }: { size?: number; style?: StyleProp<ImageStyle> }) {
  return (
    <Image
      source={ICON}
      style={[{ width: size, height: size, borderRadius: Math.round(size * 0.28) }, style]}
      resizeMode="cover"
    />
  );
}
