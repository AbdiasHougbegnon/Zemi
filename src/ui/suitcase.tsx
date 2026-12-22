import { useWindowDimensions } from 'react-native';
import Svg, { Circle, ClipPath, Defs, G, Path, Rect, Text } from 'react-native-svg';
import { colors, fonts } from './theme';

// Motif inspiré du wax : six rangées de pastilles, décalées une fois sur deux.
const dots = Array.from({ length: 6 }, (_, row) =>
  Array.from({ length: 5 }, (_unused, col) => ({
    x: 138 + (row % 2) * 14 + col * 28,
    y: 124 + row * 25,
    color: (row + col) % 2 ? colors.yellow : colors.white,
  }))).flat();

type Props = { origin: string; destination: string; tag: string };

export function Suitcase({ origin, destination, tag }: Props) {
  // Sur un petit téléphone, l'image rétrécit pour laisser voir la recherche.
  const { height } = useWindowDimensions();
  const size = Math.max(190, Math.min(286, 286 - (780 - height) * 0.7));
  return (
    <Svg width="100%" height={size} viewBox="0 0 390 286" accessibilityLabel={`Une valise à motif wax entre ${origin} et ${destination}`}>
      <Path d="M48 212 Q195 -112 342 212" fill="none" stroke={colors.indigo} strokeWidth={2.5} strokeDasharray="3 8" strokeLinecap="round" />
      <Circle cx={48} cy={214} r={8} fill={colors.white} stroke={colors.indigo} strokeWidth={4} />
      <Circle cx={342} cy={214} r={8} fill={colors.red} stroke={colors.indigo} strokeWidth={4} />
      <Text x={48} y={246} textAnchor="middle" fontSize={16} fontFamily={fonts.bold} fill={colors.indigo}>{origin}</Text>
      <Text x={342} y={246} textAnchor="middle" fontSize={16} fontFamily={fonts.bold} fill={colors.indigo}>{destination}</Text>
      <Path
        transform="translate(195 50)"
        d="M26 0 Q26 -4 19 -4 L7 -4 L-6 -19 L-11 -19 L-4 -4 L-16 -4 L-21 -10 L-25 -10 L-22 0 L-25 10 L-21 10 L-16 4 L-4 4 L-11 19 L-6 19 L7 4 L19 4 Q26 4 26 0 Z"
        fill={colors.red}
      />
      <Path d="M128 272 L300 272 L262 260 L140 260 Z" fill={colors.shadow} />
      <Path d="M174 118 V88 H216 V118" fill="none" stroke={colors.indigo} strokeWidth={6} strokeLinejoin="round" />
      <Rect x={150} y={256} width={16} height={14} rx={5} fill={colors.dark} />
      <Rect x={224} y={256} width={16} height={14} rx={5} fill={colors.dark} />
      <Defs>
        <ClipPath id="valise"><Rect x={138} y={112} width={114} height={148} rx={16} /></ClipPath>
      </Defs>
      <G clipPath="url(#valise)">
        <Rect x={138} y={112} width={114} height={148} fill={colors.indigo} />
        {dots.map((dot) => (
          <G key={`${dot.x}-${dot.y}`}>
            <Circle cx={dot.x} cy={dot.y} r={11} fill={dot.color} />
            <Circle cx={dot.x} cy={dot.y} r={7} fill={colors.indigo} />
            <Circle cx={dot.x} cy={dot.y} r={3.5} fill={colors.coral} />
          </G>
        ))}
        <Rect x={138} y={180} width={114} height={12} fill={colors.red} />
        <Rect x={236} y={112} width={16} height={148} fill={colors.dark} opacity={0.45} />
      </G>
      <Rect x={138} y={112} width={114} height={148} rx={16} fill="none" stroke={colors.indigo} strokeWidth={5} />
      <Rect x={183} y={175} width={24} height={22} rx={5} fill={colors.white} stroke={colors.indigo} strokeWidth={3} />
      <Path d="M216 98 L252 112" stroke={colors.indigo} strokeWidth={2} />
      <G transform="rotate(9 282 122)">
        <Rect x={250} y={104} width={68} height={36} rx={7} fill={colors.white} stroke={colors.indigo} strokeWidth={2.5} />
        <Text x={286} y={128} textAnchor="middle" fontSize={18} fontFamily={fonts.bold} fill={colors.indigo}>{tag}</Text>
        <Circle cx={258} cy={122} r={2.5} fill={colors.indigo} />
      </G>
    </Svg>
  );
}
