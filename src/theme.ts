import { Platform } from 'react-native';

export const C = {
  bg: '#05070d',
  bgSoft: '#080b15',
  panel: 'rgba(9, 13, 25, 0.94)',
  panelSoft: 'rgba(255, 255, 255, 0.045)',
  panelHover: 'rgba(255, 255, 255, 0.08)',
  card: 'rgba(255, 255, 255, 0.028)',
  border: 'rgba(255, 255, 255, 0.08)',
  borderSoft: 'rgba(255, 255, 255, 0.06)',
  borderStrong: 'rgba(255, 255, 255, 0.14)',
  text: '#ffffff',
  textSoft: 'rgba(255, 255, 255, 0.72)',
  textMid: 'rgba(255, 255, 255, 0.52)',
  textDim: 'rgba(255, 255, 255, 0.4)',
  textFaint: 'rgba(255, 255, 255, 0.28)',
  fuchsia: '#e879f9',
  fuchsiaDeep: '#c026d3',
  violet: '#a78bfa',
  emerald: '#34d399',
  amber: '#fbbf24',
  amberSoft: 'rgba(251, 191, 36, 0.8)',
  sky: '#38bdf8',
  rose: '#fb7185',
  white: '#ffffff',
  black: '#000000',
};

export const F = {
  display: 'SpaceGrotesk_700Bold',
  displaySemi: 'SpaceGrotesk_600SemiBold',
  body: 'Inter_400Regular',
  bodyMedium: 'Inter_500Medium',
  bodySemi: 'Inter_600SemiBold',
  bodyBold: 'Inter_700Bold',
  mono: 'JetBrainsMono_400Regular',
  monoSemi: 'JetBrainsMono_600SemiBold',
};

export const glassShadow = Platform.select({
  web: { boxShadow: '0 12px 40px rgba(0, 0, 0, 0.45)' } as object,
  ios: {
    shadowColor: '#000',
    shadowOpacity: 0.45,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 10 },
  },
  android: { elevation: 12 },
  default: {},
});

export function hexToRgba(hex: string, alpha: number): string {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const n = Number.parseInt(full, 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
