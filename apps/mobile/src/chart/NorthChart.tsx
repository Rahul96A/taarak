import React from 'react';
import { View } from 'react-native';
import Svg, { Line, Rect, Text as SvgText } from 'react-native-svg';
import { colors } from '../theme';
import { NORTH_LINES, PLANET_AREA, SIGN_LABEL_POS, arrangeLabels } from './layout';

/**
 * North Indian diamond chart. `placements` maps sign index (0 = Mesha) to labels.
 * Uses the same geometry module as the server-side PDF renderer.
 */
export function NorthChart({ size, ascSign, placements, testID }: { size: number; ascSign: number; placements: Map<number, string[]>; testID?: string }): React.JSX.Element {
  const s = size;
  return (
    <View testID={testID} accessible accessibilityRole="image">
      <Svg width={s} height={s} viewBox={`0 0 ${s} ${s}`}>
        <Rect x={1} y={1} width={s - 2} height={s - 2} fill={colors.panel} stroke={colors.indigo} strokeWidth={1.5} rx={6} />
        {NORTH_LINES.map(([x1, y1, x2, y2], i) => (
          <Line key={i} x1={x1 * s} y1={y1 * s} x2={x2 * s} y2={y2 * s} stroke={colors.indigo} strokeWidth={1.2} />
        ))}
        {Array.from({ length: 12 }, (_, h) => {
          const sign = (ascSign + h) % 12;
          const [sx, sy] = SIGN_LABEL_POS[h]!;
          const area = PLANET_AREA[h]!;
          const rows = arrangeLabels(placements.get(sign) ?? [], area.narrow);
          const lh = s * 0.052;
          const top = area.y * s - ((rows.length - 1) * lh) / 2;
          return (
            <React.Fragment key={h}>
              <SvgText x={sx * s} y={sy * s + 4} fontSize={s * 0.038} fontWeight="700" fill={colors.saffron} textAnchor="middle">
                {String(sign + 1)}
              </SvgText>
              {rows.map((row, i) => (
                <SvgText key={i} x={area.x * s} y={top + i * lh + 4} fontSize={s * 0.042} fontWeight="700" fill={colors.ink} textAnchor="middle">
                  {row.join(' ')}
                </SvgText>
              ))}
            </React.Fragment>
          );
        })}
      </Svg>
    </View>
  );
}
