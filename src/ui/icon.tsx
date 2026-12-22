import Svg, { Circle, Path } from 'react-native-svg';
import { colors } from './theme';

const paths = {
  home: 'M4 11l8-7 8 7v9h-5v-6H9v6H4z',
  travel: 'M8 7V4h8v3M4 7h16v13H4zM9 7v13M15 7v13',
  parcels: 'M4 8l8-4 8 4v9l-8 4-8-4zM4 8l8 4 8-4M12 12v9',
  chat: 'M4 5h16v11H11l-5 4v-4H4z',
  person: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 20.5c.6-4 3.6-6 7.5-6s6.9 2 7.5 6z',
  back: 'M15 5l-7 7 7 7',
  next: 'M9 5l7 7-7 7',
  close: 'M6 6l12 12M18 6L6 18',
  check: 'M5 12.5l4.5 4.5L19 7',
} as const;
export type IconName = keyof typeof paths;

type Props = { name: IconName; size?: number; color?: string; fill?: string; width?: number };

/** Décoratif : le texte ou le bouton autour porte toujours le sens. */
export function Icon({ name, size = 24, color = colors.indigo, fill = 'none', width = 2 }: Props) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      <Path d={paths[name]} fill={fill} stroke={color} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

const STAR = 'M12 2.8l2.8 6 6.5.8-4.8 4.5 1.3 6.5L12 17.4l-5.8 3.2 1.3-6.5L2.7 9.6l6.5-.8z';
export function Star({ on, size = 32 }: { on: boolean; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      <Path d={STAR} fill={on ? colors.yellow : colors.white} stroke={colors.indigo} strokeWidth={1.6} strokeLinejoin="round" />
    </Svg>
  );
}

/** Pastille d'étape du suivi : cochée, ou vide. */
export function StepDot({ done }: { done: boolean }) {
  return (
    <Svg width={26} height={26} viewBox="0 0 26 26" aria-hidden>
      <Circle cx={13} cy={13} r={11} fill={done ? colors.indigo : colors.white} stroke={done ? colors.indigo : colors.input} strokeWidth={3} />
      {done && <Path d="M8 13l4 4 7-8" fill="none" stroke={colors.white} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" />}
    </Svg>
  );
}
