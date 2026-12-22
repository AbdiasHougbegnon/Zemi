import { Text as NativeText, type TextProps } from 'react-native';
import { type Color, colors, fonts } from './theme';

const kinds = {
  brand: { fontFamily: fonts.brand, fontSize: 26, lineHeight: 30 },
  hero: { fontFamily: fonts.title, fontSize: 34, lineHeight: 37 },
  title: { fontFamily: fonts.title, fontSize: 30, lineHeight: 34 },
  header: { fontFamily: fonts.title, fontSize: 23, lineHeight: 26 },
  amount: { fontFamily: fonts.title, fontSize: 48, lineHeight: 52 },
  big: { fontFamily: fonts.bold, fontSize: 20, lineHeight: 26 },
  strong: { fontFamily: fonts.bold, fontSize: 16, lineHeight: 22 },
  label: { fontFamily: fonts.semibold, fontSize: 16, lineHeight: 22 },
  body: { fontFamily: fonts.regular, fontSize: 16, lineHeight: 22 },
  small: { fontFamily: fonts.regular, fontSize: 14, lineHeight: 20 },
  note: { fontFamily: fonts.regular, fontSize: 13, lineHeight: 18 },
} as const;
const headings = ['hero', 'title', 'header'];

type Props = TextProps & { kind?: keyof typeof kinds; color?: Color };

export function Text({ kind = 'body', color = 'indigo', style, ...props }: Props) {
  return (
    <NativeText
      accessibilityRole={headings.includes(kind) ? 'header' : undefined}
      {...props}
      style={[kinds[kind], { color: colors[color] }, style]}
    />
  );
}
