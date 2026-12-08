import React from 'react';
import Svg, { Circle, Defs, LinearGradient, Path, Polygon, Stop } from 'react-native-svg';

/** Taarak mark: an eight-pointed saffron star rising over a crescent, on deep indigo. */
export function starPoints(cx: number, cy: number, r: number, inner = 0.38, points = 8): string {
  const pts: string[] = [];
  for (let i = 0; i < points * 2; i++) {
    const a = (Math.PI / points) * i - Math.PI / 2;
    const rr = i % 2 === 0 ? r : r * inner;
    pts.push(`${(cx + rr * Math.cos(a)).toFixed(2)},${(cy + rr * Math.sin(a)).toFixed(2)}`);
  }
  return pts.join(' ');
}

export function Logo({ size = 72 }: { size?: number }): React.JSX.Element {
  return (
    <Svg width={size} height={size} viewBox="0 0 100 100">
      <Defs>
        <LinearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor="#3A2C82" />
          <Stop offset="1" stopColor="#1C1545" />
        </LinearGradient>
        <LinearGradient id="star" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor="#F6B35C" />
          <Stop offset="1" stopColor="#E07A22" />
        </LinearGradient>
      </Defs>
      <Circle cx="50" cy="50" r="48" fill="url(#bg)" />
      <Path d="M24 66 A30 30 0 0 0 76 66 A34 34 0 0 1 24 66 Z" fill="#F3D9BE" opacity={0.9} />
      <Polygon points={starPoints(50, 44, 26)} fill="url(#star)" />
      <Circle cx="50" cy="44" r="4.5" fill="#FFF6E8" />
    </Svg>
  );
}
