// src/theme.ts — centralized design tokens for StreakWar

export const C = {
  bg:          '#101316',
  card:        '#1B2025',
  cardAlt:     '#22292F',
  surface:     '#292F36',
  border:      'rgba(255,255,255,0.10)',
  borderAlt:   'rgba(255,255,255,0.19)',
  text:        '#F7F4EF',
  text2:       '#BAC3CD',
  muted:       '#AAB6C3',
  muted2:      '#99A7B7',
  dimmed:      '#94A0AF',
  primary:     '#FF8758',
  primaryDark: '#F57547',
  primarySoft: '#FFAE8B',
  warmText:    '#FFE5CC',
  warmMuted:   '#D8B4A0',
  goalAccent:  '#D0F96A',
  celebration: '#FFE0A3',
  onPrimary:   '#1E1510',
  success:     '#22C55E',
  successSoft: '#8AE6AF',
  error:       '#EF4444',
  warning:     '#F59E0B',
  info:        '#3B82F6',
  gold:        '#F59E0B',
  silver:      '#9CA3AF',
  bronze:      '#B45309',
  purple:      '#8B5CF6',
} as const;

/** Convert hex color to rgba with given alpha (0–1) */
export const a = (hex: string, alpha: number): string => {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r},${g},${b},${alpha})`;
};

export const F = {
  disp:   'Inter_800ExtraBold',
  bold:   'Inter_700Bold',
  medium: 'Inter_500Medium',
  ui:     'Inter_400Regular',
} as const;
