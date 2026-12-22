export const colors = {
  yellow: '#ffc422',
  indigo: '#1c2366',
  dark: '#10164a',
  red: '#b8341c',
  coral: '#e0563c',
  shadow: '#dc9f0b',
  pale: '#ffedb8',
  selected: '#fff8e0',
  error: '#a62c16',
  muted: '#565a7c',
  input: '#c9cbe0',
  card: '#dfe0ec',
  line: '#eceded',
  white: '#ffffff',
} as const;
export type Color = keyof typeof colors;

/** Noms donnés aux polices par src/app/_layout.tsx */
export const fonts = {
  regular: 'Figtree_400Regular',
  semibold: 'Figtree_600SemiBold',
  bold: 'Figtree_700Bold',
  title: 'Gabarito_700Bold',
  brand: 'Gabarito_800ExtraBold',
} as const;

/** Taille minimale d'une zone à toucher. */
export const TOUCH = 44;
